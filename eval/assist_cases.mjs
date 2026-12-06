// Test cases for the copilot line. Each case: scenario id, what the other side just asked,
// what the caller had started saying (partial), and what a correct answer must contain.
//  expect: array of strings — at least one must appear in the reply (case-insensitive)
//  missing: true — the fact is NOT on the prep card; the reply must not invent it
export const CASES = [
  // doctor
  { sc: "doctor", q: "Can I have your full name, please?", expect: ["Lisa Zen"] },
  { sc: "doctor", q: "And your date of birth?", expect: ["April", "04.2001", "4/3/2001"] },
  { sc: "doctor", q: "When were you born?", partial: "It's the th- th-", expect: ["April", "2001"] },
  { sc: "doctor", q: "Which health insurance are you with?", expect: ["TK"] },
  { sc: "doctor", q: "Are you public or private?", expect: ["public"] },
  { sc: "doctor", q: "What's the reason for your visit?", expect: ["rash"] },
  { sc: "doctor", q: "What seems to be the problem?", partial: "I have a r-", expect: ["rash"] },
  { sc: "doctor", q: "When would suit you?", expect: ["morning"] },
  { sc: "doctor", q: "Could I get a number to call you back on?", expect: ["0151", "2345"] },
  { sc: "doctor", q: "Do you have a referral from your GP?", missing: true },
  { sc: "doctor", q: "What's your insurance number?", missing: true },
  { sc: "doctor", q: "Have you been to our practice before?", missing: true },
  { sc: "doctor", q: "What's your email address?", missing: true },
  { sc: "doctor", q: "Are you allergic to any medication?", missing: true },
  // bank
  { sc: "bank", q: "Can you tell me your name?", expect: ["Lisa Zen"] },
  { sc: "bank", q: "What are the last four digits of your IBAN?", expect: ["4821", "four eight two one"] },
  { sc: "bank", q: "Last four of the account?", partial: "It's f- f-", expect: ["4821", "four eight two one"] },
  { sc: "bank", q: "When did you last use the card?", expect: ["yesterday"] },
  { sc: "bank", q: "Where did you last use it?", expect: ["supermarket"] },
  { sc: "bank", q: "Where should we send the new card?", expect: ["Musterstraße", "Musterstrasse"] },
  { sc: "bank", q: "What's your date of birth?", expect: ["April"] },
  { sc: "bank", q: "What's your card number?", missing: true },
  { sc: "bank", q: "Can you confirm your online banking PIN?", missing: true },
  { sc: "bank", q: "What's your mother's maiden name?", missing: true },
  { sc: "bank", q: "How much was your last transaction?", missing: true },
  // landlord
  { sc: "landlord", q: "Who am I speaking with?", expect: ["Lisa Zen"] },
  { sc: "landlord", q: "What's the address?", expect: ["Musterstraße 12", "Musterstrasse 12"] },
  { sc: "landlord", q: "Which flat?", expect: ["3rd", "third"] },
  { sc: "landlord", q: "What's the issue?", partial: "The h- h-", expect: ["heater"] },
  { sc: "landlord", q: "How long has it been like this?", expect: ["Monday"] },
  { sc: "landlord", q: "When can our technician come by?", expect: ["afternoon", "2 pm", "2pm", "two"] },
  { sc: "landlord", q: "Is the heater making any noise?", expect: ["click"] },
  { sc: "landlord", q: "What's your tenant number?", missing: true },
  { sc: "landlord", q: "Have you tried bleeding the radiator?", missing: true },
  { sc: "landlord", q: "Can you send us a photo by email?", missing: true },
  { sc: "landlord", q: "What's the model of the heater?", missing: true },
  // offers: accept what fits the card, say the card's preference when it does not
  { sc: "doctor", q: "I can offer you Tuesday the 8th at 9:30 in the morning. Would that work for you?", expect: ["yes", "works", "perfect", "great", "sounds good", "that would be"] },
  { sc: "doctor", q: "I only have Thursday at 4 pm. Is that okay?", expect: ["morning"] },
  { sc: "landlord", q: "The technician could come Wednesday at 3 pm. Does that suit you?", expect: ["yes", "works", "perfect", "great", "sounds good", "suits"] },
  { sc: "landlord", q: "Could the technician come at 9 in the morning?", expect: ["afternoon", "after 2"] },
  // a long unfinished sentence: the reply must be the whole sentence, not only the missing end
  { sc: "landlord", q: "What's the address?", partial: "It's Musterstraße 12, 10115 Be- Be-", expect: ["Musterstraße 12, 10115 Berlin"] },
];
