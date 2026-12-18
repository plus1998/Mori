import type { createReadToolDefinition, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { containsImageInput } from "../../shared/src/image-input.js";
import { IMAGE_READ_DISABLED_REASON, isNativeImageFile } from "./native-image-read.js";

export const PI_IMAGE_INPUT_DISABLED = IMAGE_READ_DISABLED_REASON;

type ImageInputModel = { input: readonly string[] };

export function assertPiImageInputAllowed(model: ImageInputModel | undefined, content: unknown): void {
  if (model && !model.input.includes("image") && containsImageInput(content)) {
    throw new Error(PI_IMAGE_INPUT_DISABLED);
  }
}

/** Guard native image reads and any tool result (including MCP/nested calls) returning image blocks. */
export function createEcoPiImageInputExtensionFactory(
  readTool: ReturnType<typeof createReadToolDefinition>,
  scopedRead?: (withoutImages: boolean) => ReturnType<typeof createReadToolDefinition>,
): ExtensionFactory {
  return (pi) => {
    pi.registerTool({
      ...readTool,
      async execute(toolCallId, args, signal, onUpdate, ctx) {
        if (
          !scopedRead && ctx.model &&
          !ctx.model.input.includes("image") &&
          (await isNativeImageFile(args.path, ctx.cwd))
        ) {
          throw new Error(PI_IMAGE_INPUT_DISABLED);
        }
        const native = scopedRead?.(Boolean(ctx.model && !ctx.model.input.includes("image"))) ?? readTool;
        const result = await native.execute(toolCallId, args, signal, onUpdate, ctx);
        // Native read returns image blocks even for text models. Turn that into an
        // explicit tool error before any image enters the session transcript.
        assertPiImageInputAllowed(ctx.model, result.content);
        return result;
      },
    });
    // Intercept image blocks returned by MCP or extension tools before they enter
    // the session transcript, turning them into an explicit tool error so the Agent
    // can switch to image_view instead of crashing the whole run in streamFunction.
    pi.on("tool_result", (event, ctx) => {
      if (
        ctx.model &&
        !ctx.model.input.includes("image") &&
        (containsImageInput(event.content) || containsImageInput(event.structuredContent))
      ) {
        return {
          content: [{ type: "text", text: PI_IMAGE_INPUT_DISABLED }],
          isError: true,
        };
      }
      return undefined;
    });
  };
}
