export interface ModelReview {
  action: "allow" | "human_required" | "deny";
  rationale: string;
  reviewEvidence?: string[];
}

export function reviewFields(review: Pick<ModelReview, "rationale" | "reviewEvidence">) {
  return {
    reviewRationale: review.rationale,
    ...(review.reviewEvidence?.length ? { reviewEvidence: review.reviewEvidence } : {}),
  };
}

/** Model advice may auto-allow one action; an adverse prediction never rejects on the user's behalf. */
export function modelApprovalOutcome(review: ModelReview) {
  if (review.action === "deny") {
    return {
      ...review,
      action: "human_required" as const,
      rationale: `审批模型建议拒绝，已转交用户决定。${review.rationale}`,
    };
  }
  return { ...review, action: review.action };
}
