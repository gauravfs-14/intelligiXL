/** Client-safe benchmark presets: public text-classification datasets with
 * a ready-made Smart Column (question + option descriptions) and a reference
 * label column. Used by "Import from Hugging Face" and the research CLI. */

export interface BenchmarkPreset {
  id: string;
  name: string;
  description: string;
  hub: { dataset: string; config: string; split: string };
  /** Columns sent to the model. */
  textColumns: string[];
  /** The gold label column in the source dataset. */
  labelColumn: string;
  /** Source label value -> option name, when they differ. Values missing
   * from this map are used as-is. */
  labelMap?: Record<string, string>;
  /** Name of the reference column written into the imported dataset. */
  referenceName: string;
  smartColumn: {
    name: string;
    question: string;
    instructions?: string;
    /** Option name -> description (criteria). */
    options: Record<string, string | null>;
  };
  defaultLimit: number;
  /** Models documented as trained on this source (possible contamination). */
  knownOverlap: { model: string; note: string }[];
  license: string;
  url: string;
}

const BANKING77_INTENTS = [
  "activate_my_card", "age_limit", "apple_pay_or_google_pay", "atm_support", "automatic_top_up",
  "balance_not_updated_after_bank_transfer", "balance_not_updated_after_cheque_or_cash_deposit", "beneficiary_not_allowed",
  "cancel_transfer", "card_about_to_expire", "card_acceptance", "card_arrival", "card_delivery_estimate", "card_linking",
  "card_not_working", "card_payment_fee_charged", "card_payment_not_recognised", "card_payment_wrong_exchange_rate",
  "card_swallowed", "cash_withdrawal_charge", "cash_withdrawal_not_recognised", "change_pin", "compromised_card",
  "contactless_not_working", "country_support", "declined_card_payment", "declined_cash_withdrawal", "declined_transfer",
  "direct_debit_payment_not_recognised", "disposable_card_limits", "edit_personal_details", "exchange_charge", "exchange_rate",
  "exchange_via_app", "extra_charge_on_statement", "failed_transfer", "fiat_currency_support", "get_disposable_virtual_card",
  "get_physical_card", "getting_spare_card", "getting_virtual_card", "lost_or_stolen_card", "lost_or_stolen_phone",
  "order_physical_card", "passcode_forgotten", "pending_card_payment", "pending_cash_withdrawal", "pending_top_up",
  "pending_transfer", "pin_blocked", "receiving_money", "Refund_not_showing_up", "request_refund", "reverted_card_payment?",
  "supported_cards_and_currencies", "terminate_account", "top_up_by_bank_transfer_charge", "top_up_by_card_charge",
  "top_up_by_cash_or_cheque", "top_up_failed", "top_up_limits", "top_up_reverted", "topping_up_by_card",
  "transaction_charged_twice", "transfer_fee_charged", "transfer_into_account", "transfer_not_received_by_recipient",
  "transfer_timing", "unable_to_verify_identity", "verify_my_identity", "verify_source_of_funds", "verify_top_up",
  "virtual_card_not_working", "visa_or_mastercard", "why_verify_identity", "wrong_amount_of_cash_received",
  "wrong_exchange_rate_for_cash_withdrawal",
];

/** "reverted_card_payment?" -> "reverted card payment" */
export function humanizeIntent(intent: string): string {
  return intent.replace(/\?$/, "").replace(/_/g, " ").toLowerCase();
}

export const BENCHMARK_PRESETS: BenchmarkPreset[] = [
  {
    id: "sst2",
    name: "SST-2",
    description: "Binary sentiment of movie-review sentences. Validation split (the test split has no public labels).",
    hub: { dataset: "stanfordnlp/sst2", config: "default", split: "validation" },
    textColumns: ["sentence"],
    labelColumn: "label",
    referenceName: "gold_sentiment",
    smartColumn: {
      name: "Sentiment",
      question: "What is the sentiment of this movie review sentence?",
      options: {
        positive: "The sentence expresses a favorable opinion of the movie.",
        negative: "The sentence expresses an unfavorable opinion of the movie.",
      },
    },
    defaultLimit: 872,
    knownOverlap: [{ model: "Kev", note: "Trained on SST-5, which contains the same sentences with finer labels." }],
    license: "Unknown (research use)",
    url: "https://huggingface.co/datasets/stanfordnlp/sst2",
  },
  {
    id: "ag_news",
    name: "AG News",
    description: "News-article topics, 4 classes.",
    hub: { dataset: "fancyzhx/ag_news", config: "default", split: "test" },
    textColumns: ["text"],
    labelColumn: "label",
    referenceName: "gold_topic",
    smartColumn: {
      name: "Topic",
      question: "Which topic is this news article about?",
      options: {
        World: "International news: politics, government, conflicts, diplomacy, world events.",
        Sports: "Sports: games, teams, athletes, competitions.",
        Business: "Business: companies, markets, the economy, finance, trade.",
        "Sci/Tech": "Science and technology: computing, the internet, software, space, research.",
      },
    },
    defaultLimit: 2000,
    knownOverlap: [{ model: "Kev", note: "AG News is in Kev's training mix (held-out examples only in its evaluations)." }],
    license: "Non-commercial research",
    url: "https://huggingface.co/datasets/fancyzhx/ag_news",
  },
  {
    id: "trec",
    name: "TREC",
    description: "Question classification by expected answer type, 6 coarse classes.",
    hub: { dataset: "SetFit/TREC-QC", config: "default", split: "test" },
    textColumns: ["text"],
    labelColumn: "label_coarse_text",
    labelMap: {
      abbreviation: "abbreviation",
      entities: "entity",
      "description and abstract concepts": "description",
      "human beings": "human",
      locations: "location",
      "numeric values": "numeric",
    },
    referenceName: "gold_answer_type",
    smartColumn: {
      name: "Answer type",
      question: "What type of answer is this question asking for?",
      options: {
        abbreviation: "An abbreviation, or what an abbreviation stands for.",
        entity: "An entity: an object, animal, color, product, event, language, substance, term or other thing.",
        description: "A description, definition, explanation, reason or manner.",
        human: "A person, group of people, organization, or a description of someone.",
        location: "A place: city, country, mountain, state or other location.",
        numeric: "A number: count, date, distance, money, percentage, period, speed, temperature or other quantity.",
      },
    },
    defaultLimit: 500,
    knownOverlap: [{ model: "Kev", note: "TREC is in Kev's training mix." }],
    license: "Unknown (research use)",
    url: "https://huggingface.co/datasets/SetFit/TREC-QC",
  },
  {
    id: "dbpedia",
    name: "DBpedia-14",
    description: "Wikipedia article categories, 14 classes.",
    hub: { dataset: "fancyzhx/dbpedia_14", config: "dbpedia_14", split: "test" },
    textColumns: ["title", "content"],
    labelColumn: "label",
    referenceName: "gold_category",
    smartColumn: {
      name: "Category",
      question: "What kind of entity is this Wikipedia article about?",
      options: {
        Company: "A business or company.",
        EducationalInstitution: "A school, college, university or other educational institution.",
        Artist: "An artist: musician, painter, writer, actor or other creative person.",
        Athlete: "A sportsperson or athlete.",
        OfficeHolder: "A politician or other holder of a public office.",
        MeanOfTransportation: "A vehicle, ship, aircraft, train or other means of transportation.",
        Building: "A building or other man-made structure.",
        NaturalPlace: "A natural place: mountain, river, lake, island or other geographic feature.",
        Village: "A village or small settlement.",
        Animal: "An animal species.",
        Plant: "A plant species.",
        Album: "A music album.",
        Film: "A film or movie.",
        WrittenWork: "A book, novel, journal, magazine or other written work.",
      },
    },
    defaultLimit: 2000,
    knownOverlap: [{ model: "Kev", note: "DBpedia-14 is in Kev's training mix." }],
    license: "CC BY-SA 3.0",
    url: "https://huggingface.co/datasets/fancyzhx/dbpedia_14",
  },
  {
    id: "banking77",
    name: "Banking77",
    description: "Fine-grained customer-service intents, 77 classes. The high-cardinality stress test.",
    hub: { dataset: "legacy-datasets/banking77", config: "default", split: "test" },
    textColumns: ["text"],
    labelColumn: "label",
    labelMap: Object.fromEntries(BANKING77_INTENTS.map((i) => [i, humanizeIntent(i)])),
    referenceName: "gold_intent",
    smartColumn: {
      name: "Intent",
      question: "Which customer intent does this online-banking query express?",
      options: Object.fromEntries(BANKING77_INTENTS.map((i) => [humanizeIntent(i), null])),
    },
    defaultLimit: 3080,
    knownOverlap: [{ model: "Kev", note: "Banking77 is in Kev's training mix." }],
    license: "CC BY 4.0",
    url: "https://huggingface.co/datasets/legacy-datasets/banking77",
  },
  {
    id: "emotion",
    name: "Emotion",
    description: "Dominant emotion in English tweets, 6 classes. Not in Kev's documented training data.",
    hub: { dataset: "dair-ai/emotion", config: "split", split: "test" },
    textColumns: ["text"],
    labelColumn: "label",
    referenceName: "gold_emotion",
    smartColumn: {
      name: "Emotion",
      question: "Which emotion does the author of this text express most strongly?",
      options: {
        sadness: "Sadness, grief, disappointment, loneliness or feeling down.",
        joy: "Joy, happiness, contentment or excitement.",
        love: "Love, affection, caring, fondness or longing for someone.",
        anger: "Anger, irritation, frustration or resentment.",
        fear: "Fear, anxiety, nervousness or worry.",
        surprise: "Surprise, amazement or astonishment.",
      },
    },
    defaultLimit: 2000,
    knownOverlap: [],
    license: "Research use (see dataset card)",
    url: "https://huggingface.co/datasets/dair-ai/emotion",
  },
];

export function getPreset(id: string): BenchmarkPreset | undefined {
  return BENCHMARK_PRESETS.find((p) => p.id === id);
}
