/**
 * The few Node APIs the e2e specs and a node-side vitest use. Declared here instead of adding
 * @types/node, a new dependency, for a handful of functions.
 */
declare module "node:fs" {
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function rmSync(path: string, options?: { force?: boolean }): void;
  export function writeFileSync(path: string, data: string): void;
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function readdirSync(path: string, options: { withFileTypes: true }): { name: string; isDirectory(): boolean }[];
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}
declare const process: { pid: number; cwd(): string };
declare module "node:child_process" {
  export function execFileSync(file: string, args: string[], options?: { cwd?: string; encoding?: "utf8"; stdio?: "pipe" }): string;
  export function execFile(file: string, args: string[], options: { cwd?: string; encoding?: "utf8" },
    done: (error: Error | null, stdout: string, stderr: string) => void): void;
}
declare module "node:http" {
  export interface IncomingMessage { url?: string; headers: Record<string, string | undefined> }
  export interface ServerResponse { writeHead(status: number, headers: Record<string, string>): void; end(body: string): void }
  export interface Server { listen(port: number, host: string, done: () => void): void; close(done: () => void): void }
  export function createServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Server;
}
