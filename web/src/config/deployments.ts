/**
 * Real mainnet deployments (X Layer, chain 196). Source of truth: docs/STATUS.md "Deployed".
 * Every entry here must be checkable on chain; never add placeholder addresses.
 */
export type Hex = `0x${string}`;

export const CHAIN = {
  id: 196,
  name: "X Layer",
  rpc: "https://rpc.xlayer.tech",
  /** Read endpoints for the app, in order: OKX's public RPC, then two independent operators (OKX's had outages). */
  rpcs: ["https://rpc.xlayer.tech", "https://xlayer.drpc.org", "https://196.rpc.thirdweb.com"],
  explorer: "https://www.okx.com/web3/explorer/xlayer",
} as const;

export const explorerTx = (hash: Hex) => `${CHAIN.explorer}/tx/${hash}`;
export const explorerAddress = (addr: Hex) => `${CHAIN.explorer}/address/${addr}`;

export type ContractEntry = { key: string; label: { en: string; zh: string }; address: Hex; tx?: Hex; block?: number; note?: string };
export type CircuitEntry = {
  id: number;
  name: string;
  cells: { nand: number; latch: number };
  tx: Hex;
  block: number;
  gas: number;
};
export type TxEntry = { label: { en: string; zh: string }; tx: Hex; block: number; gas: number };

export const PROCESSOR: Hex = "0xf51fb89babe6280b6a6Dc698e38B34909076DC2E";
export const TRANSISTORS: Hex = "0xD1b8565b5A326A15B122976978502EB57a568EF9";

export const CONTRACTS: ContractEntry[] = [
  {
    key: "processor",
    label: { en: "COIN-OP processor (circuits, ERC-721)", zh: "COIN-OP 处理器（电路，ERC-721）" },
    address: PROCESSOR,
    tx: "0x0ea87abe7406f88325a0f2a9895b00fd17e08924ef6328585d332ba54264acaa",
    block: 76586176,
    note: "factory cpuAt(441)",
  },
  {
    key: "transistors",
    label: { en: "COIN-OP transistors (ERC-1155; NAND = 0, LATCH = 1)", zh: "COIN-OP 晶体管（ERC-1155；NAND = 0，LATCH = 1）" },
    address: TRANSISTORS,
    tx: "0x0ea87abe7406f88325a0f2a9895b00fd17e08924ef6328585d332ba54264acaa",
    block: 76586176,
  },
  {
    key: "challengeRelay",
    label: { en: "ChallengeRelay (TapeSend challenge requests; no owner, no funds)", zh: "ChallengeRelay（TapeSend 挑战请求；无管理员，不持有资金）" },
    address: "0xda55eb83a9801Cb29E4b33277990D9C408FaEc35",
    tx: "0x6201f2dc3736e9fdab0b00d0c35598185a9ca8d03f95d2cc38acb26bca00861e",
    block: 77254021,
  },
  {
    key: "factory",
    label: { en: "TapeOut factory", zh: "TapeOut 工厂合约" },
    address: "0x1f09DAeFA827f02CBb40967cc91b259763760761",
  },
];

export const CIRCUITS: CircuitEntry[] = [
  { id: 1, name: "counter4", cells: { nand: 30, latch: 4 }, tx: "0x971905c0097dd003ea9b1fe10659a94a954161dbb6a8c607b861a1da1b10f87d", block: 76590429, gas: 345265 },
  { id: 2, name: "lfsr16", cells: { nand: 108, latch: 16 }, tx: "0xf81d12107180d6e7dae9a68abb8c9bbb3fa939d9dfac54c7fea8bb723018eeaf", block: 76590433, gas: 552980 },
  { id: 3, name: "CARRY", cells: { nand: 250, latch: 27 }, tx: "0x00ea35afba58e7c51063d686539a314825ba741f6fbbf02512ea53e1fd1ecfd7", block: 76785164, gas: 974534 },
  { id: 4, name: "BIT RAIN", cells: { nand: 449, latch: 70 }, tx: "0x526008c9bef8a30f47a69760607f9463a498d698af48763b671d0aef3a2f361d", block: 76785167, gas: 1608519 },
];

export const SETUP_TXS: TxEntry[] = [
  { label: { en: "createCPU (processor + transistors)", zh: "createCPU（处理器 + 晶体管）" }, tx: "0x0ea87abe7406f88325a0f2a9895b00fd17e08924ef6328585d332ba54264acaa", block: 76586176, gas: 774019 },
  { label: { en: "BEM approve (factory)", zh: "BEM 授权（工厂）" }, tx: "0xbde59876825d07c431af50e53d05fa1ad0c716a645cba2faf10eed8fa0aa5797", block: 76586164, gas: 46393 },
  { label: { en: "BEM approve (transistors)", zh: "BEM 授权（晶体管）" }, tx: "0xc04768bd92621eee0d8b2586c84ffcf22f6f8933c23a9a4a3fbda1fcf616d927", block: 76590273, gas: 46381 },
  { label: { en: "mint 200 NAND (id 0)", zh: "铸造 200 个 NAND（id 0）" }, tx: "0x79fb21b4cc25b47c6e6fae217783c7dbc22f20ef8d185762f6b8d68086d49330", block: 76590276, gas: 196099 },
  { label: { en: "mint 40 LATCH (id 1)", zh: "铸造 40 个 LATCH（id 1）" }, tx: "0x819223d18b4520c4091e226923a8f5797d8cd1026a299e8447ae6e4bb8c8c63e", block: 76590278, gas: 103034 },
];

/** Each cabinet's prize coin box: the ERC-6551 container opened when the cabinet was listed (docs/STATUS.md "Deployed"). */
export const COIN_BOXES: { cabinet: "bit-rain" | "carry"; name: string; cabinetId: number; circuitId: number; address: Hex; tx: Hex }[] = [
  { cabinet: "bit-rain", name: "BIT RAIN", cabinetId: 1, circuitId: 4, address: "0x2f9378D82Ac8f92cf53fcDd2D191B667fE240F1f", tx: "0xc49a1a9880077b44611ba5ba68db6820cc08ef34993f1002bc1a83e585ba05e0" },
  { cabinet: "carry", name: "CARRY", cabinetId: 2, circuitId: 3, address: "0xD3e0ff8C59C13Bc9dEe7192eDD499e064D6134BD", tx: "0x3069ea087c542af3f41991ffe5ab5be7e231065c14dd1bd223520039f5247b53" },
];

/** Circuit the live-verify panel checks on the Proof page. */
export const VERIFY_TARGET = { processor: PROCESSOR, circuitId: 1n, steps: 8 } as const;

/**
 * COIN-OP's own contracts. null = not deployed on mainnet yet: while `hub` or `engine` is null the app says that
 * tournaments are not live. Fill all three in after the mainnet deployment (docs/CONTRACTS.md §9).
 */
/**
 * DeWEB: our processor's number in the TapeOut factory (0-based, docs/DEPLOY.md §A.1) and the site id of the lobby, the
 * one site where tournaments are played (§A.2). The lobby is circuit #1: https://1-2-441.tapekit.org/ (1.2.441.tape).
 */
export const DEWEB: { processorNumber: number; lobbySiteId: number | null } = { processorNumber: 441, lobbySiteId: 1 };

export const DEPLOYMENT: { hub: Hex | null; engine: Hex | null; verifier: Hex | null } = {
  hub: "0x5751d48dBdda49bAC6360f14186842E77B5D3Fd5",
  engine: "0xbC719517ee2093c1486C4e0D0De38A88467426aF",
  verifier: "0x769ce8134685757d59621Cd5a9c52163aBE8bB12",
};

/**
 * ChallengeRelay (TapeSend request board) that the COIN-OP relay forwards from the lobby container. null = not deployed:
 * the "Send via TapeSend" option is shown as coming soon. Deployed 2026-11-30 (docs/STATUS.md "Deployed").
 */
export const TAPESEND_RELAY: Hex | null = "0xda55eb83a9801Cb29E4b33277990D9C408FaEc35";
