import { keccak256 } from "js-sha3";
import { z } from "zod";
import { postJson } from "./http";

const ARBITRUM_RPC = "https://arb1.arbitrum.io/rpc";
const GMX_DATASTORE = "0xFD70de6b91282D8017aA4E741e9Ae325CAb992d8";
const WORD_HEX = 64;
const INT_BITS = 256;

const GETTERS = {
  uint: "getUint(bytes32)",
  int: "getInt(bytes32)",
  bool: "getBool(bytes32)",
  bytes32: "getBytes32(bytes32)",
} as const;

export type DataStoreRead = { kind: keyof typeof GETTERS; key: string };

const rpcBatch = z.array(z.object({ id: z.number(), result: z.string() }));

function word(hex: string): string {
  return hex.replace(/^0x/, "").toLowerCase().padStart(WORD_HEX, "0");
}

function encodeString(value: string): string {
  const data = Buffer.from(value, "utf8").toString("hex");
  const words = Math.ceil(data.length / WORD_HEX);
  return word("20") + word(value.length.toString(16)) +
    data.padEnd(words * WORD_HEX, "0");
}

function hashHex(hex: string): string {
  return keccak256(Buffer.from(hex, "hex"));
}

export function dataStoreKey(
  name: string,
  ...parts: ReadonlyArray<string | boolean>
): string {
  const base = hashHex(encodeString(name));
  if (parts.length === 0) return base;
  const encoded = parts.map((p) =>
    typeof p === "boolean" ? word(p ? "1" : "0") : word(p),
  );
  return hashHex([base, ...encoded].join(""));
}

function selector(signature: string): string {
  return keccak256(signature).slice(0, 8);
}

export async function readDataStore(
  reads: ReadonlyArray<DataStoreRead>,
): Promise<bigint[]> {
  const calls = reads.map((r, id) => ({
    jsonrpc: "2.0",
    id,
    method: "eth_call",
    params: [
      {
        to: GMX_DATASTORE,
        data: `0x${selector(GETTERS[r.kind])}${word(r.key)}`,
      },
      "latest",
    ],
  }));
  const answers = await postJson(ARBITRUM_RPC, calls, rpcBatch);
  return reads.map((r, id) => {
    const answer = answers.find((a) => a.id === id);
    if (!answer) throw new Error(`no DataStore answer for ${r.key}`);
    if (answer.result === "0x") {
      throw new Error(`DataStore has no code at ${GMX_DATASTORE}`);
    }
    const value = BigInt(answer.result);
    return r.kind === "int" ? BigInt.asIntN(INT_BITS, value) : value;
  });
}
