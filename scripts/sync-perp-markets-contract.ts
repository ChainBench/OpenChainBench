import path from "node:path";
import { snapshotSchema } from "../src/lib/perp-markets/snapshot-schema";
import { writeJsonSchemaContract } from "./json-schema-contract";

writeJsonSchemaContract(
	snapshotSchema,
	path.resolve(
		__dirname,
		"../harnesses/perp-markets/schema/snapshot.schema.json",
	),
	"Snapshot",
	"pnpm contract:perp-markets",
);
