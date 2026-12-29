/**
 * ecotokens-v2-shim: OpenCode v2 adapter for the V1 ecotokens plugin.
 *
 * OpenCode v2 requires a default export `{ id, setup }` and registers tool
 * hooks through `ctx.tool.hook("execute.before" | "execute.after", ...)`.
 * The ecotokens 0.34 install artifact is still a V1 plugin: it default-less
 * exports `EcotokensPlugin` returning `tool.execute.before` /
 * `tool.execute.after` hooks. This shim imports that untouched V1 file from
 * ../ecotokens/v1/ecotokens.ts and maps the two hook contracts.
 *
 * Managed by ../../shims/opencode-v2/ecotokens-shim.mjs (synced after
 * ecotokens reinstall, removed by `restore`).
 */
import { Plugin } from "@opencode/plugin"
import { EcotokensPlugin } from "../ecotokens/v1/ecotokens.ts"

type AnyRecord = Record<string, any>

const isRecord = (value: unknown): value is AnyRecord =>
  !!value && typeof value === "object" && !Array.isArray(value)

const SHELL_TOOLS = new Set(["shell", "bash", "Bash"])
const NATIVE_TOOLS = new Set(["read", "grep", "glob"])

/**
 * Read the model-visible text from a V2 completed result. Built-in read /
 * grep / glob return their rendered text in `content` (already normalized to
 * a Content array by the time execute.after runs, though the public Result
 * type also accepts a string). A string `output` is a last-resort fallback.
 * Media results containing file parts are left untouched.
 */
function resultText(result: unknown): { text: string; from: "content" | "output" } | undefined {
  if (!isRecord(result)) return undefined
  const content = result.content
  if (typeof content === "string") return { text: content, from: "content" }
  if (Array.isArray(content)) {
    if (content.length > 0) {
      const parts: string[] = []
      for (const part of content) {
        if (isRecord(part) && part.type === "text" && typeof part.text === "string") parts.push(part.text)
        else return undefined
      }
      if (parts.length > 0) return { text: parts.join("\n"), from: "content" }
    }
  }
  if (typeof result.output === "string") return { text: result.output, from: "output" }
  return undefined
}

export default Plugin.define({
  id: "ecotokens",
  async setup(ctx: AnyRecord) {
    const directory = typeof ctx?.location?.directory === "string" ? ctx.location.directory : process.cwd()
    const hooks = (await EcotokensPlugin({ directory } as any)) as AnyRecord | undefined
    const before = hooks?.["tool.execute.before"]
    const after = hooks?.["tool.execute.after"]

    if (typeof before === "function") {
      await ctx.tool.hook("execute.before", async (event: AnyRecord) => {
        if (!SHELL_TOOLS.has(event.tool)) return
        const originalInput = event.input
        if (!isRecord(originalInput)) return
        const args = { ...originalInput }
        const v1Input = { tool: "bash", sessionID: event.sessionID, callID: event.id }
        const v1Output = { args }
        await before(v1Input, v1Output)
        const nextArgs = isRecord(v1Output.args) ? v1Output.args : args
        if (nextArgs.command !== originalInput.command) {
          // Preserve every other shell input field (workdir, timeout, ...).
          event.input = { ...originalInput, ...nextArgs }
        }
      })
    }

    if (typeof after === "function") {
      await ctx.tool.hook("execute.after", async (event: AnyRecord) => {
        if (event.status !== "completed") return
        const tool = String(event.tool ?? "").toLowerCase()
        if (!NATIVE_TOOLS.has(tool)) return
        const result = event.result
        const extracted = resultText(result)
        if (!extracted) return
        const v1Input = {
          tool,
          sessionID: event.sessionID,
          callID: event.id,
          args: event.input ?? {},
        }
        const v1Output = { output: extracted.text }
        await after(v1Input, v1Output)
        const filtered = v1Output.output
        if (typeof filtered !== "string" || filtered === extracted.text) return
        event.result = {
          ...result,
          // V2 renders the model-visible tool text from `result.content`;
          // keep structured `output` and `metadata` untouched.
          content: [{ type: "text", text: filtered }],
          ...(extracted.from === "output" && !("content" in result) ? { output: filtered } : {}),
        }
      })
    }
  },
})
