import { FileShareServer, type LocalShare } from "./file-share-server";
const parent = process.parentPort;
const service = new FileShareServer((event) => parent.postMessage(event));
const timer = setInterval(() => service.sweep(), 1000);
timer.unref();
let pending = Promise.resolve();
parent.on("message", ({ data }: { data: { key: string; share?: LocalShare; stop: string } }) => {
  pending = pending.then(async () => {
    try {
      const port = data.share ? await service.add(data.share) : service.remove(data.stop);
      parent.postMessage({ key: data.key, port });
    } catch (error) {
      parent.postMessage({ key: data.key, error: String(error) });
    }
  });
});
