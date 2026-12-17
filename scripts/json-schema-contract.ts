import { z } from "zod";
import { writeOrCheck } from "./generated-files";

function isSingleRefAllOf(node: Record<string, unknown>): boolean {
	const { allOf, ...rest } = node;
	return (
		Object.keys(rest).length === 0 && Array.isArray(allOf) && allOf.length === 1
	);
}

function inlineSingleRefs(node: unknown): unknown {
	if (Array.isArray(node)) return node.map(inlineSingleRefs);
	if (node === null || typeof node !== "object") return node;
	const record = Object.fromEntries(
		Object.entries(node).map(([key, value]) => [key, inlineSingleRefs(value)]),
	);
	if (!isSingleRefAllOf(record)) return record;
	const [only] = record.allOf as unknown[];
	return only;
}

export function writeJsonSchemaContract(
	schema: z.ZodType,
	target: string,
	title: string,
	command: string,
): void {
	const document = {
		...(inlineSingleRefs(
			z.toJSONSchema(schema, { target: "draft-7", io: "input" }),
		) as object),
		title,
	};
	writeOrCheck(
		[{ target, content: `${JSON.stringify(document, null, 2)}\n` }],
		command,
	);
}
