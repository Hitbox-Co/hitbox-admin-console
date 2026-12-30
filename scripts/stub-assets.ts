/** Import first: lets Node load components that import images (Next does this in the app). */
import Module from "node:module";

const extensions = (Module as unknown as { _extensions: Record<string, (m: { exports: unknown }) => void> })._extensions;
for (const ext of [".png", ".svg", ".jpg", ".webp"]) {
  extensions[ext] = (m) => {
    m.exports = { src: "/stub.png", width: 1, height: 1 };
  };
}
