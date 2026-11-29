import { ChosenPlan } from "@rebirth-wd/shared";

/**
 * The plan a visitor picked on the marketing site arrives as `?plan=` on the sign-up URL. Sign-up, the email code
 * and creating the business all happen before the plan step, and they change the URL, so the choice is kept for
 * this tab only (sessionStorage). It only preselects an option; nothing is bought until the person confirms.
 */
const KEY = "pulse:plan-choice";

export function capturePlanChoice(search: string = location.search): void {
  const parsed = ChosenPlan.safeParse(new URLSearchParams(search).get("plan"));
  if (!parsed.success) return;
  try {
    sessionStorage.setItem(KEY, parsed.data);
  } catch {
    // Storage blocked: the plan step still works, with Free preselected.
  }
}

export function peekPlanChoice(): ChosenPlan | null {
  try {
    const parsed = ChosenPlan.safeParse(sessionStorage.getItem(KEY));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function clearPlanChoice(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}
