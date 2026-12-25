import { Player } from "../types";

/**
 * Calculates a live match rating (3.0 - 10.0) for a player based on their stats.
 */
export function calculatePlayerLiveRating(player: Player, _isGoalkeeper: boolean = false): number {
  if (!player || !player.stats) return 6.0;

  const {
    goals = 0,
    assists = 0,
    def_con = 0,
    normal_saves = 0,
    penalty_saves = 0,
    penalty_miss = 0,
    own_goal = 0,
    goal_cons = 0
  } = player.stats;

  let rating = 6.0;

  rating += goals * 1.5;
  rating += assists * 1.0;
  rating += def_con * 0.4;
  rating += normal_saves * 0.5;
  rating += penalty_saves * 1.2;
  rating -= goal_cons * 0.3;
  rating -= penalty_miss * 1.2;
  rating -= own_goal * 1.5;

  const finalRating = Math.max(3.0, Math.min(10.0, rating));
  return Math.round(finalRating * 10) / 10;
}

/**
 * High-contrast Light Mode badge classes for player ratings.
 */
export function getRatingColorClass(rating: number): { text: string; bg: string; border: string } {
  if (rating >= 8.5) {
    return {
      text: "text-emerald-800 font-extrabold",
      bg: "bg-emerald-50",
      border: "border-emerald-200"
    };
  }
  if (rating >= 7.0) {
    return {
      text: "text-green-800 font-bold",
      bg: "bg-green-50",
      border: "border-green-200"
    };
  }
  if (rating >= 6.0) {
    return {
      text: "text-slate-700 font-semibold",
      bg: "bg-slate-100",
      border: "border-slate-200"
    };
  }
  return {
    text: "text-red-700 font-bold",
    bg: "bg-red-50",
    border: "border-red-200"
  };
}
