import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { it, beforeEach, afterEach, expect, vi } from "vitest";
import { PairRoom } from "./pair-room";

class Track {
  stop = vi.fn();
  onended?: () => void;
  constructor(readonly displaySurface = "window") {}
  getSettings() {
    return { displaySurface: this.displaySurface };
  }
}
class Stream {
  constructor(
    public audio: Track[] = [],
    public video: Track[] = [],
  ) {}
  getTracks() {
    return [...this.audio, ...this.video];
  }
  getVideoTracks() {
    return this.video;
  }
  getAudioTracks() {
    return this.audio;
  }
}
const close = vi.fn();
const devices = { getDisplayMedia: vi.fn(), getUserMedia: vi.fn() };
const fetcher = vi.fn();
let change: () => void;
const peer = "12345678-1234-4123-9123-123456789abc";

beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("MediaStream", Stream);
  vi.stubGlobal(
    "RTCPeerConnection",
    class {
      connectionState = "new";
      iceGatheringState = "complete";
      localDescription = { sdp: "v=0" };
      onconnectionstatechange?: () => void;
      close = close;
      addTrack = vi.fn();
      setLocalDescription = vi.fn();
      constructor() {
        change = () => {
          this.connectionState = "disconnected";
          this.onconnectionstatechange?.();
        };
      }
    },
  );
  vi.stubGlobal("navigator", { mediaDevices: devices });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function open() {
  const panel = render(<PairRoom endpoint="/test" />);
  expect(devices.getUserMedia).not.toHaveBeenCalled();
  expect(devices.getDisplayMedia).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/workspace user ID/), {
    target: { value: peer },
  });
  return panel;
}
const start = () => fireEvent.click(screen.getByText("Start call"));
const share = () => fireEvent.click(screen.getByRole("checkbox"));
const invitation = () =>
  Response.json({
    status: "invited",
    sessionId: peer,
    version: 1,
    expiresAt: Date.now() + 120000,
  });
it("rejects a whole display, stops capture and never transmits an offer", async () => {
  const windowTrack = new Track("monitor"),
    system = new Track();
  devices.getDisplayMedia.mockResolvedValue(
    new Stream([system], [windowTrack]),
  );
  open();
  share();
  start();
  await screen.findByText(/Entire displays are disabled/);
  expect(windowTrack.stop).toHaveBeenCalledOnce();
  expect(system.stop).toHaveBeenCalledOnce();
  expect(devices.getUserMedia).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});
it("stops the selected window if the microphone is denied", async () => {
  const windowTrack = new Track();
  devices.getDisplayMedia.mockResolvedValue(new Stream([], [windowTrack]));
  devices.getUserMedia.mockRejectedValue(
    new DOMException("Denied", "NotAllowedError"),
  );
  open();
  share();
  start();
  await screen.findByText(/Check device permissions/);
  expect(windowTrack.stop).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});
it("stops a microphone permission grant that resolves after unmount", async () => {
  const mic = new Track();
  let allow!: (stream: Stream) => void;
  devices.getUserMedia.mockImplementation(
    () =>
      new Promise<Stream>((resolve) => {
        allow = resolve;
      }),
  );
  const view = open();
  start();
  view.unmount();
  allow(new Stream([mic]));
  await waitFor(() => expect(mic.stop).toHaveBeenCalledOnce());
  expect(close).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});
it("reuses a lost invitation key and stops both devices when disconnected", async () => {
  const mic = new Track(),
    windowTrack = new Track();
  devices.getDisplayMedia.mockResolvedValue(new Stream([], [windowTrack]));
  devices.getUserMedia.mockResolvedValue(new Stream([mic]));
  fetcher
    .mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce(invitation())
    .mockResolvedValueOnce(Response.json({}));
  open();
  share();
  start();
  await screen.findByText(peer);
  const headers = (i: number) => new Headers(fetcher.mock.calls[i]![1].headers);
  const key = headers(0).get("idempotency-key");
  expect(key).toBeTruthy();
  expect(headers(1).get("idempotency-key")).toBe(key);
  expect(fetcher.mock.calls[0]![1].body).toBe(fetcher.mock.calls[1]![1].body);
  change();
  await screen.findByText("Call disconnected.");
  expect(close).toHaveBeenCalledOnce();
  expect(mic.stop).toHaveBeenCalledOnce();
  expect(windowTrack.stop).toHaveBeenCalledOnce();
  expect(JSON.parse(fetcher.mock.calls[2]![1].body)).toMatchObject({
    action: "leave",
    expectedVersion: 1,
  });
});
