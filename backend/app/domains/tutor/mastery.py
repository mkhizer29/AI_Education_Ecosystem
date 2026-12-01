"""Bayesian knowledge tracing (Corbett & Anderson, 1995) per tutor unit.

p(L) is the probability the student has learned the unit. After each graded answer:
  posterior = p(L | observation), then p(L) = posterior + (1 - posterior) * p(T).
Partial credit and answers given after strong hints are blended observations, so a correct answer
after a level-3 hint moves mastery much less than an unaided one.
"""

P_INIT = 0.25
P_TRANSIT = 0.15
P_SLIP = 0.10
P_GUESS = {"choice": 0.5, "default": 0.15}
MASTERED = 0.85
MASTERED_QUICK = 0.80  # quick, accurate learners need one fewer confirmation
MASTERED_SLOW = 0.90  # students needing more time get one more confirmation


def _posterior(p: float, correct: bool, guess: float) -> float:
    if correct:
        num = p * (1 - P_SLIP)
        den = num + (1 - p) * guess
    else:
        num = p * P_SLIP
        den = num + (1 - p) * (1 - guess)
    return num / den if den else p


def update(p: float, verdict: str, answer_format: str, hint_level: int) -> float:
    guess = P_GUESS["choice"] if answer_format == "choice" else P_GUESS["default"]
    if verdict == "correct":
        weight = {0: 1.0, 1: 0.8, 2: 0.5}.get(hint_level, 0.25)
        post = p + (_posterior(p, True, guess) - p) * weight
    elif verdict == "partially_correct":
        post = 0.5 * _posterior(p, True, guess) + 0.5 * _posterior(p, False, guess)
    else:
        post = _posterior(p, False, guess)
    learned = post + (1 - post) * P_TRANSIT
    return round(min(0.99, max(0.01, learned)), 4)


def threshold(pace: str) -> float:
    return {"quick": MASTERED_QUICK, "needs_more_time": MASTERED_SLOW}.get(pace, MASTERED)


def status(p: float, evidence: int) -> str:
    if evidence == 0:
        return "not_started"
    if p >= MASTERED:
        return "secure"
    return "developing" if p >= 0.5 else "weak"
