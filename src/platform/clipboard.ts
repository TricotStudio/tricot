import { currentOs, isWindows } from './os';
import { runProgram } from './run';
import { which } from './which';

// Copying text to the person's clipboard, for the switcher's select-and-copy:
// a drag over a tab's text copies it on release. This is the shape the
// switcher's host calls through `HostOptions.copy`; what each system runs is
// built here.
//
// Where the text goes, in order:
//
//   1. The system's own clipboard, through the program that system has
//      (pbcopy, wl-copy, xclip, xsel, PowerShell), unless this is an SSH
//      session: there the program would fill the clipboard of the machine
//      Tricot runs on, not the one the person sits at.
//   2. tmux's buffer, when this runs inside tmux. Over SSH in tmux this is
//      the way out: tmux hands the text on to the outer terminal itself.
//   3. The terminal, as OSC 52, when no system clipboard took it. No terminal
//      says whether it took it, so that is a copy nobody confirmed. It is not
//      sent after a native copy worked: macOS Terminal.app ignores it, VTE
//      terminals print it as text and iTerm2 may ask whether to allow it.
//
// Nothing here throws or prints: the switcher owns the screen, and a copy that
// did not work is a word in the outcome.

// Where a copy went: the system's own clipboard, tmux's buffer, or the
// terminal (OSC 52, which no terminal confirms), or nowhere, and why.
export type CopyOutcome =
  | { via: 'native'; command: string }
  | { via: 'tmux' }
  | { via: 'terminal' }
  | { via: 'none'; reason: string };

// ---- OSC 52 ------------------------------------------------------------------------

// OSC 52's form: the clipboard (`c`), the text in base64, ended by BEL.
export const osc52 = (text: string): string => `\x1b]52;c;${Buffer.from(text, 'utf8').toString('base64')}\x07`;

// Past this many bytes of text a terminal is likely to drop the sequence, or
// to choke on it, so none is sent.
export const OSC52_MAX_BYTES = 100_000;

// What tmux passes on to the outer terminal as it is: tmux reads an escape
// sequence of its own, so the sequence goes in a DCS "tmux;" wrapper with each
// of its ESC doubled. (A tmux that doesn't allow passthrough drops it.)
export const tmuxPassthrough = (sequence: string): string => `\x1bPtmux;${sequence.replaceAll('\x1b', '\x1b\x1b')}\x1b\\`;

// ---- the system's own clipboard ----------------------------------------------------

// A program that puts what it reads on its standard input on the clipboard.
export interface ClipboardCommand {
  command: string;
  args: string[];
  // Added to the environment the program runs in.
  env?: Record<string, string>;
  // The text is sent as base64 text, for a program that decodes it itself.
  base64?: boolean;
  // The program only reads ASCII right: it is left out for other text.
  asciiOnly?: boolean;
}

// Windows PowerShell's Set-Clipboard is the one that takes any text, but it
// reads its standard input in the console's code page, which is not UTF-8. So
// the text arrives as base64, which is ASCII in any code page, and is decoded
// here. The script has no double quote in it: it crosses to powershell.exe as
// one argument, from Windows' own quoting or from WSL's, which differ in how
// they treat one.
const POWERSHELL_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$base64 = [Console]::In.ReadToEnd()',
  '$text = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($base64))',
  'Set-Clipboard -Value $text',
].join('; ');

const powershell = (command: string): ClipboardCommand => ({ command, args: ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_SCRIPT], base64: true });

// clip.exe reads the console's code page too, so it is for ASCII text only.
const clip = (command: string): ClipboardCommand => ({ command, args: [], asciiOnly: true });

const overSsh = (env: NodeJS.ProcessEnv): boolean => Boolean(env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY);

const inWsl = (env: NodeJS.ProcessEnv): boolean => Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP);

// The programs this system may copy with, the one to try first first. Which of
// them is installed is the runner's to find: this asks the environment and
// the system only.
//
// - macOS: pbcopy. Without a UTF-8 locale it writes anything but ASCII
//   wrongly, and a terminal's environment may have none.
// - Windows: PowerShell.
// - WSL: Windows' own, the clipboard the person pastes from, then the Linux
//   ones, which reach the clipboard of WSLg where there is one.
// - Linux: wl-copy on Wayland, xclip or xsel on X11 (each needs its display).
//
// None over SSH: see the top.
export function clipboardCommands(env: NodeJS.ProcessEnv, os: NodeJS.Platform = currentOs()): ClipboardCommand[] {
  if (overSsh(env)) return [];
  if (os === 'darwin') return [{ command: 'pbcopy', args: [], env: { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } }];
  if (isWindows(os)) return [powershell('powershell'), clip('clip')];
  const commands: ClipboardCommand[] = inWsl(env) ? [powershell('powershell.exe'), clip('clip.exe')] : [];
  if (env.WAYLAND_DISPLAY) commands.push({ command: 'wl-copy', args: [] });
  if (env.DISPLAY) commands.push({ command: 'xclip', args: ['-selection', 'clipboard'] }, { command: 'xsel', args: ['--clipboard', '--input'] });
  return commands;
}

// ---- running one -------------------------------------------------------------------

// How long a program has to take what it was given. wl-copy, xclip and xsel
// fork to serve the clipboard, and the one Tricot started exits once it has
// read its input, so a program still running after this has stuck.
const DEADLINE_MS = 5000;

// What the copy needs of the system, so that a test can stand in for it.
export interface ClipboardPrograms {
  // Where a program is on the PATH, if it is.
  find: (command: string, env: NodeJS.ProcessEnv, os: NodeJS.Platform) => string | undefined;
  // Runs it with `input` on its standard input; whether it exited with 0.
  pipe: (command: string, args: string[], input: string, env: NodeJS.ProcessEnv) => Promise<boolean>;
}

const systemPrograms: ClipboardPrograms = {
  find: (command, env, os) => which(command, env, os),
  pipe: (command, args, input, env) =>
    new Promise<boolean>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      let finished = false;
      const finish = (worked: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve(worked);
      };
      try {
        // Its output is not read, and goes nowhere: a program that forked to serve
        // the clipboard would hold a pipe open and keep this from seeing it exit.
        const child = runProgram(command, args, { stdio: ['pipe', 'ignore', 'ignore'], env });
        child.on('error', () => finish(false));
        child.on('exit', (code) => finish(code === 0));
        // Tricot must not wait on it, or on the program it forked, past the deadline.
        child.unref();
        timer = setTimeout(() => {
          child.kill();
          finish(false);
        }, DEADLINE_MS);
        // Nor does the deadline itself keep Tricot running once the person quits.
        timer.unref?.();
        // A program that quits before it has read everything is a closed pipe here.
        child.stdin?.on('error', () => {});
        child.stdin?.end(input);
      } catch {
        finish(false);
      }
    }),
};

// A character past ASCII: one of its UTF-16 units is above 127.
function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) return false;
  return true;
}

// Copies `text` to the system's clipboard with the first program that does,
// and says which: none if there is none on the PATH, or each failed, or this
// is an SSH session.
async function copyNatively(text: string, env: NodeJS.ProcessEnv, os: NodeJS.Platform, programs: ClipboardPrograms): Promise<string | undefined> {
  for (const candidate of clipboardCommands(env, os)) {
    if (candidate.asciiOnly && !isAscii(text)) continue;
    if (!programs.find(candidate.command, env, os)) continue;
    const input = candidate.base64 ? Buffer.from(text, 'utf8').toString('base64') : text;
    if (await programs.pipe(candidate.command, candidate.args, input, { ...env, ...candidate.env })) return candidate.command;
  }
  return undefined;
}

// Puts `text` in tmux's paste buffer. With `outer`, tmux also hands it to the
// terminal around it (`-w`, from tmux 3.2: an older one refuses the flag, so it
// is asked again without).
async function copyToTmux(text: string, env: NodeJS.ProcessEnv, outer: boolean, programs: ClipboardPrograms): Promise<boolean> {
  if (outer && (await programs.pipe('tmux', ['load-buffer', '-w', '-'], text, env))) return true;
  return programs.pipe('tmux', ['load-buffer', '-'], text, env);
}

// Copies `text`; `toTerminal` writes bytes to the real terminal, for OSC 52.
// Says where it went, and never throws.
export async function copyText(
  text: string,
  toTerminal: (bytes: string) => void,
  env: NodeJS.ProcessEnv = process.env,
  os: NodeJS.Platform = currentOs(),
  programs: ClipboardPrograms = systemPrograms,
): Promise<CopyOutcome> {
  if (!text) return { via: 'none', reason: 'nothing is selected' };
  try {
    const native = await copyNatively(text, env, os, programs);
    // tmux is asked to pass it on to the terminal only when no system clipboard
    // has it, for the reason OSC 52 is held back below: that is what -w sends.
    const tmux = env.TMUX ? await copyToTmux(text, env, !native, programs) : false;
    if (native) return { via: 'native', command: native };
    const tooLong = Buffer.byteLength(text, 'utf8') > OSC52_MAX_BYTES;
    if (!tooLong) {
      const sequence = osc52(text);
      toTerminal(env.TMUX ? tmuxPassthrough(sequence) : sequence);
    }
    if (tmux) return { via: 'tmux' };
    if (!tooLong) return { via: 'terminal' };
    return { via: 'none', reason: "too long for the terminal's clipboard" };
  } catch {
    return { via: 'none', reason: 'the copy failed' };
  }
}
