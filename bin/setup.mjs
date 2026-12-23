import { createContext } from "../lib/host.mjs";
import { inspect } from "../lib/report.mjs";

const { lines } = inspect(createContext());
process.stdout.write(
  `${["Nothing to configure. What the plugin sees:", ...lines].join("\n")}\n`,
);
