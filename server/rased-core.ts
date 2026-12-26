// راصد — shared server logic.
//
// The handlers live in ../api so the Vercel functions and the local dev server
// run exactly the same code: one AI client, one prompt set, one fallback chain.
// This file only re-exports them for server.ts (the local Express + Vite server).
export {
  handleProcessText,
  handleGenerateInsights,
  healthPayload,
  normalizeSpokenText,
  aiErrorCode,
} from "../api/process-text";
export type { HandlerResult } from "../api/process-text";
