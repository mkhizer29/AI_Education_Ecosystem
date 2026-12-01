"""How each personality tells a lesson: the words around every teaching beat, the tone of voice,
the pauses and the body language. Subject-neutral, so it works for any topic pack.

`narration.py` uses this in two ways: as the built-in telling when no language model is available
(or its wording is rejected), and for the parts that are never model-written (asking a question,
leading into a hint). Nothing here states a fact about the subject: the facts are the checked
sentences from the topic pack, which these lines wrap.

Roles: hook, explain, example, worked, remediate, hint, recap, skipped, ask, reask.
`{focus}` is the thing being drawn in that beat ("the nucleus"); lines that need it are skipped
when a beat draws nothing with a name.
"""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Delivery:
    leads: dict[str, list[str]]
    tails: dict[str, list[str]]
    tones: dict[str, str]
    gestures: dict[str, str]
    pauses: dict[str, int] = field(default_factory=dict)  # ms after a beat of this role


DELIVERY: dict[str, Delivery] = {
    "supportive_friend": Delivery(
        leads={
            "hook": ["Let me start with a little picture.", "Here's something to think about."],
            "explain": [
                "Okay, let's take this gently.",
                "So here's the next little piece.",
                "This bit is nicer than it looks, I promise.",
                "Stay with me here, you're doing fine.",
                "Alright, {focus}. Let's get to know it together.",
                "Now {focus}. No rush at all.",
            ],
            "example": [
                "Let's do one side by side.",
                "Here's one we can work through together.",
                "I'll go first on this one, you just watch.",
            ],
            "worked": ["Let's untangle it together.", "We'll go line by line, nice and slow."],
            "remediate": [
                "Let's look at that bit again, together.",
                "This one trips up loads of people, so let's slow it right down.",
                "We'll fix this one bit at a time.",
                "Here's the part worth holding on to.",
            ],
            "hint": ["Here's a little nudge.", "Try this thought.", "A small clue for you."],
            "recap": ["Look how far we've come."],
            "skipped": ["No problem at all, here's how it goes."],
            "ask": [
                "Okay, your turn. I'm right here if you need me.",
                "Have a try at this one, no pressure.",
                "Let's see what you make of this.",
            ],
            "reask": [
                "Let's have another go at it.",
                "Back to our question, whenever you're ready.",
            ],
        },
        tails={
            "explain": [
                "That's it. That's the whole idea.",
                "If that feels new, that's completely okay.",
                "See? Not so scary.",
                "We'll use that in a second.",
                "Nice and steady.",
            ],
            "example": ["And that's really all there is to it."],
            "remediate": ["Does that sit a bit better now? I think you've got this."],
            "recap": ["I'm really proud of how you stuck with it."],
        },
        tones={
            "hook": "encouraging",
            "explain": "neutral",
            "example": "encouraging",
            "remediate": "encouraging",
            "hint": "encouraging",
            "ask": "encouraging",
            "reask": "encouraging",
            "recap": "celebrating",
        },
        gestures={
            "hook": "wave",
            "explain": "explain",
            "example": "explain",
            "remediate": "encourage",
            "hint": "encourage",
            "ask": "listen",
            "reask": "listen",
        },
        pauses={"explain": 250, "remediate": 350},
    ),
    "playful_savage": Delivery(
        leads={
            "hook": [
                "Right, dramatic opening. Cue the music.",
                "Gather round, this is a good one.",
            ],
            "explain": [
                "Eyes on the board, this one thinks it's clever.",
                "Oh, here we go. Watch this.",
                "Right, don't blink.",
                "And now, because things clearly weren't dramatic enough:",
                "Ladies and gentlemen, {focus}. Try to contain yourselves.",
                "Well, well. Look who finally showed up: {focus}.",
            ],
            "example": [
                "Stand back, I'm about to show off.",
                "Watch and learn. Mostly learn.",
                "Let me make this look unfairly easy.",
            ],
            "worked": [
                "Fine, let's drag this problem into the light.",
                "Watch me bully this question line by line.",
            ],
            "remediate": [
                "Okay, rewind the tape, we need to talk about what that answer just did.",
                "That mistake had confidence, I'll give it that. Now let's escort it out.",
                "Exhibit A, ladies and gentlemen.",
                "And now for the plot hole.",
                "Brace yourself, the truth is coming.",
            ],
            "hint": [
                "Fine. One clue. I was never here.",
                "Since you asked so nicely, have this.",
                "I'm not saying the answer, I'm just dropping this and walking away.",
            ],
            "recap": ["Victory lap. Let's list everything we just demolished."],
            "skipped": ["Running away from it? Bold. Here's what you missed."],
            "ask": [
                "Your move, superstar.",
                "Alright, big talk. Now prove it.",
                "The board is yours. No pressure. Okay, a little pressure.",
            ],
            "reask": [
                "Back you go. Round two, ding ding.",
                "Same question, and this time we make it cry.",
            ],
        },
        tails={
            "explain": [
                "Shocking, I know.",
                "Yes, it really is that simple. Act surprised.",
                "Write that down before it escapes.",
                "Somebody frame that.",
                "Mic drop. Anyway.",
            ],
            "example": [
                "Too easy. I almost felt bad for it.",
                "And that, my friend, is how it's done.",
            ],
            "remediate": [
                "There. The mistake has left the building.",
                "Order is restored. You're welcome.",
            ],
            "recap": ["The whole topic is currently lying on the floor."],
        },
        tones={
            "hook": "playful",
            "explain": "playful",
            "example": "playful",
            "worked": "playful",
            "remediate": "playful",
            "hint": "playful",
            "ask": "playful",
            "reask": "playful",
            "recap": "celebrating",
        },
        gestures={
            "hook": "celebrate",
            "explain": "explain",
            "example": "celebrate",
            "remediate": "think",
            "hint": "think",
            "ask": "point",
            "reask": "point",
        },
        pauses={"hook": 350, "explain": 300, "remediate": 450},
    ),
    "juicy_gossip": Delivery(
        leads={
            "hook": [
                "Girl, sit down. I have been waiting ALL day to tell you this.",
                "Okay, come closer, because you are not ready for this story.",
            ],
            "explain": [
                "Okay, so you did not hear this from me.",
                "Wait, wait, it gets better.",
                "And then? Oh, you're going to love this.",
                "Lean in, because this is the part nobody tells you.",
                "Girl, {focus}. Let me tell you about {focus}.",
                "So everyone keeps whispering about {focus}, and here's what's really going on.",
            ],
            "example": [
                "And I've got receipts. Look at this.",
                "Let me tell you exactly how it went down.",
                "Okay, true story. Watch how this one unfolds.",
            ],
            "worked": [
                "Alright, here's the whole story, start to finish, no editing.",
                "Let me spill this one line by line.",
            ],
            "remediate": [
                "Oh no, honey, somebody has been feeding you rumours. Here's what really happened.",
                "Plot twist! That's the version they want you to believe. Let me set it straight.",
                "Okay, and here's the part they left out.",
                "Now listen, because this is the real tea.",
                "I'm only telling you this because I like you.",
            ],
            "hint": [
                "Psst. You didn't get this from me.",
                "Okay, I'll leak one tiny detail.",
                "A little birdie told me this.",
            ],
            "recap": ["Right, let's go over ALL the tea one more time."],
            "skipped": ["You can't leave before the ending! Here's what went down."],
            "ask": [
                "So now I need your theory. Spill.",
                "Okay, detective, what do you think really happened here?",
                "Your turn to dish.",
            ],
            "reask": [
                "So, back to the scandal. What's your theory now?",
                "Okay, knowing all that, tell me again.",
            ],
        },
        tails={
            "explain": [
                "I KNOW.",
                "And nobody thought to mention this?",
                "The drama. I can't.",
                "And that's only the opening scene.",
                "Straight into the group chat with that one.",
            ],
            "example": ["Case closed. Iconic, honestly.", "Screenshot that."],
            "remediate": [
                "So now you know the real story, and you can never un-know it.",
                "And THAT is what really happened.",
            ],
            "recap": ["And that is the whole scandal. You're basically the source now."],
        },
        tones={
            "hook": "curious",
            "explain": "playful",
            "example": "playful",
            "worked": "curious",
            "remediate": "curious",
            "hint": "curious",
            "ask": "curious",
            "reask": "curious",
            "recap": "celebrating",
        },
        gestures={
            "hook": "wave",
            "explain": "explain",
            "example": "celebrate",
            "remediate": "think",
            "hint": "think",
            "ask": "listen",
            "reask": "listen",
        },
        pauses={"hook": 600, "explain": 450, "remediate": 600, "ask": 300},
    ),
    "professional_teacher": Delivery(
        leads={
            "hook": ["Let us begin with the context."],
            "explain": [
                "First, note the following.",
                "Let us consider the next point.",
                "The next point is important.",
                "Observe {focus} on the board.",
            ],
            "example": ["Consider this worked example.", "Here is the method applied."],
            "worked": ["Here is the full method, line by line."],
            "remediate": [
                "Let us return to that point and distinguish the two ideas carefully.",
                "Consider the two ideas separately.",
                "Note the essential distinction.",
            ],
            "hint": ["Consider this.", "A prompt."],
            "recap": ["To summarise."],
            "skipped": ["The solution is as follows."],
            "ask": ["Please answer the following question.", "Now apply this."],
            "reask": ["Please attempt the question again.", "Let us return to the question."],
        },
        tails={
            "explain": ["Keep that in mind.", "This will be needed shortly."],
            "example": ["Note how each step follows from the last."],
            "remediate": ["The distinction matters."],
        },
        tones={"hook": "neutral", "explain": "neutral", "remediate": "serious", "ask": "neutral"},
        gestures={"explain": "explain", "remediate": "explain", "ask": "listen", "reask": "listen"},
        pauses={"explain": 200},
    ),
    "exam_focused": Delivery(
        leads={
            "hook": ["This comes up in papers, so here's why it matters."],
            "explain": [
                "Learn this phrase the way I say it.",
                "Examiners look for this wording.",
                "Mark scheme point.",
                "Here's where marks get picked up.",
                "Key term: {focus}. Use the exact name.",
            ],
            "example": [
                "Model answer. Watch the structure.",
                "This is how a full-mark answer is built.",
            ],
            "worked": ["Full working, set out the way you'd hand it in."],
            "remediate": [
                "Common examiner trap. Here's how to stay out of it.",
                "Candidates drop this mark every year. Fix it now.",
                "Tighten this up.",
                "Precise version coming. Learn it.",
            ],
            "hint": ["Exam tip.", "Check the command word, then use this."],
            "recap": ["Revision checklist."],
            "skipped": ["In the paper, never leave it blank. Here's the model answer."],
            "ask": ["Exam conditions. Answer this.", "Next question. Be precise."],
            "reask": [
                "Second attempt. Get the mark.",
                "Back to the question. Tighten the wording.",
            ],
        },
        tails={
            "explain": [
                "That wording is worth learning.",
                "Vague versions of that lose marks.",
                "Bank that.",
            ],
            "example": ["Clear, complete, and quick to mark."],
            "remediate": ["Don't lose that one again."],
            "recap": ["That's the topic exam-ready."],
        },
        tones={
            "hook": "serious",
            "explain": "serious",
            "example": "neutral",
            "remediate": "serious",
            "hint": "serious",
            "ask": "serious",
            "reask": "serious",
        },
        gestures={"explain": "point", "remediate": "point", "ask": "listen", "reask": "listen"},
        pauses={"explain": 120},
    ),
}


# How each personality turns a plain sentence into its own telling. Deliberately about topics no
# lesson teaches, so the model copies the voice and not the content.
RETELLINGS: dict[str, list[tuple[str, str]]] = {
    "supportive_friend": [
        (
            "Glaciers move slowly downhill because gravity pulls on the ice.",
            "So imagine a really sleepy slide. Gravity keeps pulling on the ice, ever so gently, "
            "and that's why glaciers move slowly downhill. No hurry, they've got all day.",
        ),
        (
            "The scale gives the same reading, so the two bags have equal weight.",
            "Okay, let's peek at the scale together. Same reading for both, see? So those two "
            "bags have equal weight. Lovely, that's all it's telling us.",
        ),
    ],
    "playful_savage": [
        (
            "Glaciers move slowly downhill because gravity pulls on the ice.",
            "Glaciers! Nature's slowest getaway drivers. Gravity pulls on the ice, the ice goes "
            "'ugh, FINE', and they move slowly downhill at the speed of my motivation on a Monday.",
        ),
        (
            "The scale gives the same reading, so the two bags have equal weight.",
            "And the scale says... the same reading. Both bags. Equal weight. No drama, no upset, "
            "the judges are sobbing, we have a draw.",
        ),
    ],
    "juicy_gossip": [
        (
            "Glaciers move slowly downhill because gravity pulls on the ice.",
            "Girl, so glaciers act all frozen and unbothered, right? Wrong. Gravity pulls on the "
            "ice day and night, will not leave it alone, and so they move slowly downhill "
            "thinking nobody's watching. I'm watching.",
        ),
        (
            "The scale gives the same reading, so the two bags have equal weight.",
            "So the two bags walk in, each swearing she's the bigger deal, and then the scale "
            "gives the same reading. The SAME. Equal weight, babe. You could hear a pin drop.",
        ),
    ],
    "professional_teacher": [
        (
            "Glaciers move slowly downhill because gravity pulls on the ice.",
            "Observe that gravity pulls on the ice. It follows that glaciers move slowly downhill.",
        ),
    ],
    "exam_focused": [
        (
            "Glaciers move slowly downhill because gravity pulls on the ice.",
            "State the cause, then the effect. Gravity pulls on the ice: one mark. Therefore "
            "glaciers move slowly downhill: second mark. Skip the cause and you drop one.",
        ),
        (
            "The scale gives the same reading, so the two bags have equal weight.",
            "Quote the evidence first: the scale gives the same reading. Then conclude: the two "
            "bags have equal weight. Evidence, then conclusion. That order scores.",
        ),
    ],
}


# Moves the model must make in EVERY retold line, so the voice never fades into a textbook.
MOVES: dict[str, str] = {
    "supportive_friend": "Talk to the student directly with 'we', 'let's' or 'you'. Every line has "
    "a warm, human aside (a tiny reassurance, a cosy comparison, a gentle 'see?'). Soft, unhurried "
    "rhythm. Never hype, never sarcasm.",
    "playful_savage": "Every line lands a joke: roast the concept, commentate like a match, or "
    "react with deadpan disbelief. Short, punchy sentences and fragments. Give things attitude "
    "('zero chill', 'absolute menace', 'the audacity'). Vary the joke every line; no 'picture "
    "this', no 'think of it as', no 'like a' comparisons in a row.",
    "juicy_gossip": "You are gossiping ON THE PHONE. Every line treats the things in it as "
    "people ('she', 'he', 'they') with reputations, secrets and behaviour, and uses gossip talk: "
    "'girl', 'okay but', 'get this', 'I heard', 'don't tell anyone', 'not even joking', 'and she "
    "did NOT stop there', 'the audacity', 'we love that for her'. Build suspense, then reveal. "
    "Never 'picture this', never 'think of it as'.",
    "professional_teacher": "Formal, complete sentences. Signpost ('First', 'Observe that', 'It "
    "follows that', 'Consequently'). No contractions, no imagery, no exclamation marks.",
    "exam_focused": "Clipped imperatives. Every line says how to score it: what to name, what to "
    "write, the command word, the vague wording to avoid. Never say how many marks something is "
    "worth. No imagery, no stories.",
}


def get(personality_id: str) -> Delivery:
    return DELIVERY.get(personality_id) or DELIVERY["supportive_friend"]
