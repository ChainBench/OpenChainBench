import path from "node:path";
import { historySchema } from "../src/lib/gains-stats/history-schema";
import { writeJsonSchemaContract } from "./json-schema-contract";

writeJsonSchemaContract(
	historySchema,
	path.resolve(
		__dirname,
		"../harnesses/gains-stats/schema/history.schema.json",
	),
	"History",
	"pnpm contract:gains-stats",
);
