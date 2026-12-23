import { createContext } from "../lib/host.mjs";
import { inspect } from "../lib/report.mjs";

const { installed, lines } = inspect(createContext());
process.stdout.write(`${lines.join("\n")}\n`);
process.exitCode = installed ? 0 : 1;
