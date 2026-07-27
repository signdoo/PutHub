import { optionFixtures } from "./fixtures";
import { closestDeltaPerSymbol, enrichCandidates, filterLiquidCandidates } from "./calculations";
import type { CandidateQuery, CandidateResponse, EnrichedCandidate } from "./types";

export async function getCandidates(query: CandidateQuery): Promise<CandidateResponse> {
  const params = new URLSearchParams({
    expiration: query.expiration,
    delta: String(query.targetDelta),
    liquidity: query.liquidityLevel,
    assets: query.instrumentTypes.length === 2 ? "all" : query.instrumentTypes[0],
  });
  try {
    const response = await fetch(`/api/candidates?${params}`);
    if (!response.ok) throw new Error(`Candidate API ${response.status}`);
    return await response.json() as CandidateResponse;
  } catch {
    const scoped = optionFixtures.filter((candidate) =>
      candidate.expiration === query.expiration &&
      query.instrumentTypes.includes(candidate.instrumentType)
    );
    const liquid = filterLiquidCandidates(scoped, query.liquidityLevel);
    return {
      candidates: closestDeltaPerSymbol(liquid, query.targetDelta),
      quoteTimestamp: liquid[0]?.quoteTimestamp ?? new Date().toISOString(),
      marketSession: "closed",
      delayedByMinutes: null,
      source: "fixture",
      isStale: true,
    };
  }
}

export async function getEnrichedCandidates(query: CandidateQuery): Promise<CandidateResponse & { candidates: EnrichedCandidate[] }> {
  const response = await getCandidates(query);
  return { ...response, candidates: enrichCandidates(response.candidates) };
}
