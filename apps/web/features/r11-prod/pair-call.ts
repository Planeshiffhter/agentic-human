import { workspaceRequest } from "./workspace-request";

type State = {
  sessionId: string;
  version: number;
  status: "invited" | "connected" | "ended";
  expiresAt: number;
  sdp?: string;
};
type Notice = (message: string, sessionId?: string, closed?: boolean) => void;

// Own the connection, timers and device tracks together. A late permission
// prompt can resolve after navigation or cancellation and must not restart capture.
export class PairCall {
  private readonly controller = new AbortController();
  private readonly tracks = new Set<MediaStreamTrack>();
  private readonly pc = new RTCPeerConnection();
  private readonly stream = new MediaStream();
  private refresh?: ReturnType<typeof setTimeout>;
  private expiry?: ReturnType<typeof setTimeout>;
  private session?: State;
  private readonly url: string;
  constructor(
    endpoint: string,
    private video: HTMLVideoElement,
    private notify: Notice,
  ) {
    this.url = endpoint + "?pair=1";
    this.pc.ontrack = ({ track }) => {
      if (this.controller.signal.aborted) {
        track.stop();
        return;
      }
      this.stream.addTrack(track);
      this.video.srcObject = this.stream;
      void this.video
        .play()
        .catch(() => this.message("Press play for your partner’s audio."));
    };
    this.pc.onconnectionstatechange = () => {
      if (
        ["failed", "disconnected", "closed"].includes(this.pc.connectionState)
      )
        this.stop("Call disconnected.");
      else if (this.pc.connectionState === "connected")
        this.message("Connected");
    };
    window.addEventListener("pagehide", this.leave);
  }
  private leave = () => this.stop("Call ended.");
  private message(text: string) {
    if (!this.controller.signal.aborted)
      this.notify(text, this.session?.sessionId);
  }
  stop(reason = "Call ended.") {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    window.removeEventListener("pagehide", this.leave);
    clearTimeout(this.refresh);
    clearTimeout(this.expiry);
    this.pc.ontrack = null;
    this.pc.onconnectionstatechange = null;
    for (const track of this.tracks) track.stop();
    this.tracks.clear();
    for (const track of this.stream.getTracks()) track.stop();
    this.video.srcObject = null;
    this.pc.close();
    const state = this.session;
    if (state && state.status !== "ended") {
      void workspaceRequest(this.url, {
        method: "POST",
        keepalive: true,
        headers: {
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          schemaVersion: 1,
          action: "leave",
          sessionId: state.sessionId,
          expectedVersion: state.version,
        }),
      }).catch(() => {});
    }
    this.notify(reason, undefined, true);
  }
  private async capture(screen: boolean) {
    const media = screen
      ? await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
          monitorTypeSurfaces: "exclude",
        } as DisplayMediaStreamOptions)
      : await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false,
        });
    const all = media.getTracks();
    const chosen = screen
      ? media.getVideoTracks()[0]
      : media.getAudioTracks()[0];
    for (const t of all) if (t !== chosen) t.stop();
    if (!chosen) throw Error("Device unavailable.");
    if (this.controller.signal.aborted) {
      chosen.stop();
      throw Error("Cancelled.");
    }
    this.tracks.add(chosen);
    if (
      screen &&
      !["browser", "window"].includes(chosen.getSettings().displaySurface ?? "")
    )
      throw Error("Choose one tab or window. Entire displays are disabled.");
    chosen.onended = this.leave;
    this.pc.addTrack(chosen, media);
  }
  private async request(id: string, body?: object) {
    const key = crypto.randomUUID();
    const path =
      this.url + (body ? "" : "&sessionId=" + encodeURIComponent(id));
    const signal = this.controller.signal;
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      let res: Response;
      try {
        res = await workspaceRequest(path, {
          method: body ? "POST" : "GET",
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
          ...(body
            ? {
                headers: {
                  "content-type": "application/json",
                  "idempotency-key": key,
                },
                body: JSON.stringify({ schemaVersion: 1, ...body }),
              }
            : {}),
        });
      } catch {
        if (attempt === 0 && body) continue;
        throw Error("Connection lost. Start a new call.");
      }
      if (!res.ok) {
        if (res.status >= 500 && attempt === 0 && body) continue;
        throw Error(
          [401, 403].includes(res.status)
            ? "Access revoked."
            : "Room unavailable. Check the invitation or retry.",
        );
      }
      const state = (await res.json()) as State;
      signal.throwIfAborted();
      if (
        !state.sessionId ||
        (id && state.sessionId !== id) ||
        !Number.isFinite(state.expiresAt) ||
        state.expiresAt <= Date.now()
      )
        throw Error("Room expired.");
      this.session = state;
      clearTimeout(this.expiry);
      this.expiry = setTimeout(
        () => this.stop("Room expired."),
        state.expiresAt - Date.now(),
      );
      if (state.status === "ended") throw Error("Your partner ended the call.");
      return state;
    }
    throw Error("Room unavailable.");
  }
  private async description() {
    const pc = this.pc;
    await pc.setLocalDescription();
    if (pc.iceGatheringState !== "complete") {
      await new Promise<void>((resolve, reject) => {
        const deadline = AbortSignal.any([
          this.controller.signal,
          AbortSignal.timeout(8000),
        ]);
        function done() {
          deadline.removeEventListener("abort", end);
          pc.removeEventListener("icegatheringstatechange", changed);
        }
        function end() {
          done();
          reject(Error("Connection setup timed out."));
        }
        function changed() {
          if (pc.iceGatheringState === "complete") {
            done();
            resolve();
          }
        }
        if (deadline.aborted) {
          end();
          return;
        }
        deadline.addEventListener("abort", end, { once: true });
        pc.addEventListener("icegatheringstatechange", changed);
        changed();
      });
    }
    return pc.localDescription?.sdp;
  }
  private recheck(id: string) {
    if (this.controller.signal.aborted) return;
    this.refresh = setTimeout(async () => {
      try {
        const state = await this.request(id);
        if (
          !this.pc.remoteDescription &&
          state.status === "connected" &&
          state.sdp
        )
          await this.pc.setRemoteDescription({
            type: "answer",
            sdp: state.sdp,
          });
        this.recheck(id);
      } catch (err) {
        this.fail(err);
      }
    }, 3000);
  }
  private fail(err: unknown) {
    this.stop(
      err instanceof DOMException
        ? "Media unavailable. Check device permissions and retry."
        : err instanceof Error
          ? err.message
          : "Unable to connect.",
    );
  }
  async start(id: string, join: boolean, screen: boolean) {
    try {
      if (join) {
        const state = await this.request(id);
        if (state.status !== "invited" || !state.sdp)
          throw Error("Invitation is no longer open.");
        await this.pc.setRemoteDescription({ type: "offer", sdp: state.sdp });
        await this.capture(false);
        await this.request(id, {
          action: "answer",
          sessionId: id,
          expectedVersion: state.version,
          sdp: await this.description(),
        });
        this.message("Connecting…");
      } else {
        if (screen) await this.capture(true);
        await this.capture(false);
        await this.request("", {
          action: "invite",
          peerId: id,
          mediaMode: screen ? "voice+screen" : "voice",
          sdp: await this.description(),
        });
        this.message("Send the session ID to your invited partner.");
      }
      if (this.session) this.recheck(this.session.sessionId);
    } catch (err) {
      this.fail(err);
    }
  }
}
