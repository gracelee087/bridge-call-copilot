// Demo scenarios: what the simulated other side wants, and the caller's prep card.
export const SCENARIOS = [
  {
    id: "doctor",
    title: "Book a doctor's appointment",
    other: "You are the receptionist at Dr. Weber's family practice. The caller wants an appointment. You need: full name, date of birth, health insurance, reason for visit, and a preferred time. Offer a concrete slot that matches their preference.",
    prep: {
      name: "Lisa Zen",
      date_of_birth: "3 April 2001",
      insurance: "TK, public insurance",
      reason: "itchy rash on my arm for two weeks",
      preferred_time: "weekday mornings",
      phone: "0151 2345 6789",
    },
  },
  {
    id: "bank",
    title: "Block a lost bank card",
    other: "You are an agent at the bank's card service line. The caller lost their debit card. You need: full name, date of birth, the last four digits of the account (IBAN), and when they last used the card. Then confirm the card is blocked and a new one will be posted.",
    prep: {
      name: "Lisa Zen",
      date_of_birth: "3 April 2001",
      iban_last_four: "4821",
      last_used: "yesterday evening at a supermarket",
      address: "Musterstraße 12, 10115 Berlin",
    },
  },
  {
    id: "landlord",
    title: "Report a broken heater",
    other: "You work at the property management office. A tenant is calling about a repair. You need: name, address and flat number, what is broken, since when, and when a technician can come in.",
    prep: {
      name: "Lisa Zen",
      address: "Musterstraße 12, 10115 Berlin",
      flat: "3rd floor, left",
      problem: "the heater in the bedroom is cold and makes a clicking noise",
      since: "last Monday",
      available: "any afternoon after 2 pm",
    },
  },
];

// How long the other side waits in silence before reacting (ms), by impatience level.
export const PATIENCE = {
  1: { nudge: 9000, hangup: 18000 },
  2: { nudge: 6000, hangup: 12000 },
  3: { nudge: 3500, hangup: 7000 },
};

export const LINES = {
  opening: "Hi, just so you know, I have a stammer, so I may need a little more time to answer. Thanks for your patience.",
  holdOn: "One moment, please. I'm using a speech assistant.",
  nudge: "Hello? Are you still there?",
  hangup: "I'm sorry, I have other callers waiting. Please call back later. Goodbye.",
};
