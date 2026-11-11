import "./load-env";
import { runMarketScan } from "../src/lib/run-market-scan";

const force = process.argv.includes("--force");

runMarketScan({ force })
  .then((result) => {
    if (result.skipped) process.exit(0);
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
