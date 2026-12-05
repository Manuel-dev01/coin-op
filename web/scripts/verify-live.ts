/** Run the Proof page's live verification from the command line (read-only eth_call).  tsx scripts/verify-live.ts [steps] [circuitId] */
import { CHAIN, VERIFY_TARGET } from "../src/config/deployments";
import { verifyCircuitOnchain } from "../src/engine/verify";

const r = await verifyCircuitOnchain({
  rpc: CHAIN.rpcs,
  processor: VERIFY_TARGET.processor,
  circuitId: process.argv[3] ? BigInt(process.argv[3]) : VERIFY_TARGET.circuitId,
  steps: Number(process.argv[2] ?? VERIFY_TARGET.steps),
  delayMs: 250,
});
console.log(`chain ${r.chainId} block ${r.block} netlist ${r.netlistBytes} B ${r.netlistHash}`);
console.log("chain info", r.chainInfo, "sim info", r.simInfo, "infoMatch", r.infoMatch);
for (const s of r.steps) console.log(s.tick, s.state, s.inputs, "chain", s.chain.join(","), "sim", s.sim.join(","), s.match ? "OK" : "MISMATCH");
console.log(r.allMatch ? "ALL MATCH" : "MISMATCH");
process.exit(r.allMatch ? 0 : 1);
