// Minimal stand-in for the ecotokens 0.34 V1 install artifact. It intentionally
// keeps the V1 shape (named export, no default export) and the observable hook
// contract used by the V2 shim tests.
type HookInput = { tool: string; sessionID?: string; callID?: string; args?: any };
type HookOutput = { args?: any; output?: string };

const record = (globalThis as any).__ecotokensFixture ?? ((globalThis as any).__ecotokensFixture = { calls: [] as any[], directories: [] as string[] });

const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

export async function EcotokensPlugin(options: { directory: string }) {
  record.directories.push(options.directory);
  return {
    "tool.execute.before": async (input: HookInput, output: HookOutput) => {
      record.calls.push({ phase: "before", input: { ...input }, output: JSON.parse(JSON.stringify(output)) });
      if (input.tool !== "bash") return;
      const command = output.args?.command;
      if (typeof command !== "string" || !command.trim()) return;
      if (command.includes("ecotokens filter ")) return;
      output.args = { ...output.args, command: "ecotokens filter " + quote(command) };
    },
    "tool.execute.after": async (input: HookInput, output: HookOutput) => {
      record.calls.push({ phase: "after", input: { ...input }, output: { ...output } });
      if (!["read", "grep", "glob"].includes(input.tool)) return;
      const text = output.output;
      if (typeof text !== "string" || text.length < 200) return;
      output.output = "[eco:" + input.tool + "] " + text.slice(0, 160) + " …";
    },
  };
}
