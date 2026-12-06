// Browser tape-out and listing (Create steps 04-05): the plan mirrors contracts/script/Cabinets.s.sol, and the calldata
// and event decoding round-trip through the same ABIs the processor and CabinetEngine use.
import { describe, expect, it } from "vitest";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";
import { cabinets } from "../src/cabinets";
import { PROCESSOR } from "../src/config/deployments";
import { cellsOf } from "../src/ui/pages/Create";
import {
  cabinetIdFromLogs, circuitIdFromLogs, engineListAbi, GAS_MARGIN, listData, nextListStep, nextTapeStep, planTapeout, siteNameFor, tapeAbi,
  tapeoutData, type TapeState,
} from "../src/lib/tapeoutFlow";

const me: Address = "0x00000000000000000000000000000000000000a1";
const engine: Address = "0xbC719517ee2093c1486C4e0D0De38A88467426aF";
const base: TapeState = {
  transistors: "0xD1b8565b5A326A15B122976978502EB57a568EF9", mintPrice: 1000n, protocolFee: 1_000_000n, tapeFee: 1_300_000_000_000_000n,
  bem: 10n ** 8n, bemAllowance: 0n, haveNand: 0n, haveLatch: 0n, okb: 10n ** 17n,
};

describe("tape-out plan", () => {
  it("counts the transistors a launch cabinet burns (CARRY: 250 NAND, 27 LATCH, as its fixture says)", () => {
    const carry = cabinets.find((c) => c.id === "carry")!;
    expect(cellsOf(carry)).toEqual({ nand: 250, latch: 27 });
  });
  it("mints only what is missing, one protocol fee per mint call", () => {
    expect(planTapeout({ nand: 250, latch: 27 }, base)).toEqual({ mintNand: 250n, mintLatch: 27n, bemCost: 277n * 1000n + 2n * 1_000_000n });
    expect(planTapeout({ nand: 250, latch: 27 }, { ...base, haveNand: 300n })).toEqual({ mintNand: 0n, mintLatch: 27n, bemCost: 27n * 1000n + 1_000_000n });
    expect(planTapeout({ nand: 250, latch: 27 }, { ...base, haveNand: 250n, haveLatch: 27n }).bemCost).toBe(0n);
  });
  it("walks approve → mint NAND → mint LATCH → tape out, and stops on missing BEM or OKB", () => {
    const c = { nand: 250, latch: 27 };
    expect(nextTapeStep(null, me, c)).toBe("connect");
    expect(nextTapeStep(base, null, c)).toBe("connect");
    expect(nextTapeStep({ ...base, bem: 0n }, me, c)).toBe("shortBem");
    expect(nextTapeStep({ ...base, okb: base.tapeFee + GAS_MARGIN - 1n }, me, c)).toBe("gas");
    expect(nextTapeStep(base, me, c)).toBe("approve");
    expect(nextTapeStep({ ...base, bemAllowance: 10n ** 8n }, me, c)).toBe("mintNand");
    expect(nextTapeStep({ ...base, bemAllowance: 10n ** 8n, haveNand: 250n }, me, c)).toBe("mintLatch");
    expect(nextTapeStep({ ...base, haveNand: 250n, haveLatch: 27n }, me, c)).toBe("tapeout");
  });
  it("tapes out with the CAB-1 shape and the exact netlist bytes", () => {
    const nl: Hex = "0x0102030405";
    const d = decodeFunctionData({ abi: tapeAbi, data: tapeoutData(nl) });
    expect(d.functionName).toBe("tapeout");
    expect(d.args).toEqual([nl, 21, 86]);
  });
  it("finds the new circuit in the processor's mint Transfer, and ignores other contracts and recipients", () => {
    const topics = (to: Address, id: bigint) =>
      encodeEventTopics({ abi: tapeAbi, eventName: "Transfer", args: { from: "0x0000000000000000000000000000000000000000", to, id } }) as Hex[];
    const logs = [
      { address: "0x0000000000000000000000000000000000000bad", topics: topics(me, 9n), data: "0x" as Hex },
      { address: PROCESSOR.toLowerCase(), topics: topics("0x00000000000000000000000000000000000000b2", 7n), data: "0x" as Hex },
      { address: PROCESSOR, topics: topics(me, 5n), data: "0x" as Hex },
    ];
    expect(circuitIdFromLogs(logs, me)).toBe(5n);
    expect(circuitIdFromLogs(logs.slice(0, 2), me)).toBeNull();
  });
});

describe("listing", () => {
  const ls = { owner: me, depositor: "0x0000000000000000000000000000000000000000" as Address, cabinetId: 0n, openFee: 8n * 10n ** 16n, okb: 10n ** 17n };
  it("transfer first, then list as the depositor; stops when listed, short of the opener fee, or not ours", () => {
    expect(nextListStep(ls, me, engine)).toBe("transfer");
    expect(nextListStep({ ...ls, owner: engine, depositor: me }, me, engine)).toBe("list");
    expect(nextListStep({ ...ls, owner: engine, depositor: me, okb: ls.openFee }, me, engine)).toBe("gas");
    expect(nextListStep({ ...ls, owner: engine, depositor: "0x00000000000000000000000000000000000000b2" }, me, engine)).toBe("notOwner");
    expect(nextListStep({ ...ls, cabinetId: 3n }, me, engine)).toBe("listed");
  });
  it("lists with the creator as meta.creator and the DeWEB name our launch cabinets use", () => {
    const d = decodeFunctionData({ abi: engineListAbi, data: listData(5n, { tickHz: 6, maxTicks: 270, creator: me }) });
    expect(d.functionName).toBe("listCabinet");
    expect(d.args[0]).toBe(PROCESSOR);
    expect(d.args[1]).toBe(5n);
    expect({ ...d.args[2]!, creator: d.args[2]!.creator.toLowerCase() }).toEqual({ tickHz: 6, maxTicks: 270, version: 1, creator: me, siteName: "5.2.441.tape" });
    expect(siteNameFor(4n)).toBe("4.2.441.tape"); // cabinet #1 on mainnet carries exactly this
  });
  it("reads the cabinet id from CabinetListed", () => {
    const topics = encodeEventTopics({ abi: engineListAbi, eventName: "CabinetListed", args: { cabinetId: 3n, processor: PROCESSOR, circuitId: 5n } }) as Hex[];
    const data = encodeAbiParameters([{ type: "address" }, { type: "address" }], ["0x00000000000000000000000000000000000000c0", me]);
    expect(cabinetIdFromLogs([{ address: engine, topics, data }], engine)).toBe(3n);
    expect(cabinetIdFromLogs([{ address: PROCESSOR, topics, data }], engine)).toBeNull();
  });
});
