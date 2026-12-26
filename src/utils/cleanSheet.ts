import { Player } from "../types";

/** Goals the team conceded: every player on the team carries the same conceded count. */
export const teamConceded = (players: Player[]) =>
  (players || []).reduce((max, p) => Math.max(max, p.stats?.goal_cons || 0), 0);

/**
 * شباك نظيفة: صح لكل لاعب في فريق لسه مخدش ولا جون، وغلط أول ما يدخل فيه جون.
 * بتتحسب لحظياً من الأهداف اللي دخلت، فلو الهدف اتشال بترجع صح لوحدها.
 */
export const cleanSheetFor = (players: Player[]) => (teamConceded(players) === 0 ? 1 : 0);

export const cleanSheetMap = (players: Player[]) => {
  const value = cleanSheetFor(players);
  const out: Record<string, number> = {};
  (players || []).forEach((p) => {
    out[p.id] = value;
  });
  return out;
};
