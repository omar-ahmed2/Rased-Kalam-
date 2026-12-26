import { Player } from "../types";

/** A player counts as his team's keeper for a match if he recorded at least one save (normal or penalty). */
export const hasSave = (p: Player) =>
  (p.stats?.normal_saves || 0) + (p.stats?.penalty_saves || 0) > 0;

/** Goals the team conceded: every player on the team carries the same conceded count. */
export const teamConceded = (players: Player[]) =>
  (players || []).reduce((max, p) => Math.max(max, p.stats?.goal_cons || 0), 0);

/**
 * شباك نظيفة أوتوماتيك ومقروءة بس: 1 لحارس الفريق اللي خلّص الماتش من غير أهداف،
 * و0 لغيره - وصفر للفريق كله طول ما الماتش شغال.
 */
export const cleanSheetFor = (players: Player[], player: Player, matchFinished: boolean) =>
  matchFinished && teamConceded(players) === 0 && hasSave(player) ? 1 : 0;

export const cleanSheetMap = (players: Player[], matchFinished: boolean) => {
  const out: Record<string, number> = {};
  (players || []).forEach((p) => {
    out[p.id] = cleanSheetFor(players, p, matchFinished);
  });
  return out;
};
