import { createLiveStreamController } from "./src/liveStream.js";
import fs from "node:fs";

const streamKey = fs.readFileSync(".local/youtube-stream-key", "utf8").trim();
process.env.CHROME_PATH = "/repl/tools/bin/chromium";

const live = createLiveStreamController();
console.log("starting with key", streamKey);
const result = await live.start({
  streamKey,
  ingestUrl: "rtmp://a.rtmp.youtube.com/live2",
  captureUrl: "http://127.0.0.1:5000/",
  width: 1280,
  height: 720,
  fps: 30,
});
console.log(JSON.stringify({ status: result.status, error: result.error }, null, 2));
await new Promise(r => setTimeout(r, 8000));
const status = live.status();
console.log("after 8s frames:", status.framesSent, "status:", status.status);
