import { moderationFormat } from "./schemas.ts";
import { moderationInstructions } from "./prompts.ts";
import { ProviderError, type Respond } from "./provider.ts";

export function normalized(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();
}

export async function moderate(respond: Respond, text: string) {
  const clean = normalized(text);
  const result = await respond(
    "moderation",
    moderationInstructions,
    { original: text, normalized: clean },
    moderationFormat,
  );
  if (
    !result ||
    typeof result !== "object" ||
    Object.keys(result).length !== 2 ||
    !("decision" in result) ||
    !("category" in result) ||
    typeof result.category !== "string"
  )
    throw new ProviderError("invalid_output");
  if (
    result.decision === "block" &&
    moderationFormat.schema.properties.category.enum.includes(
      result.category,
    ) &&
    result.category !== "safe"
  )
    return false;
  if (result.decision !== "allow" || result.category !== "safe")
    throw new ProviderError("invalid_output");
  const plain = clean
    .replace(/[1!]/g, "i")
    .replace(/0/g, "o")
    .replace(/@/g, "a")
    .replace(/\$/g, "s");
  return !/\b(?:you(?:'re| are)? (?:an? )?(?:idiot|moron|loser|piece of shit)|kill yourself|i (?:will|am going to) kill you|chutiya|madarchod|bhenchod)\b|चूतिया|मादरचोद/u.test(
    plain,
  );
}
