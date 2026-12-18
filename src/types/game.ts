export type AircraftCategory =
  | "commercial"
  | "cargo"
  | "military"
  | "business"
  | "historic";

export type AircraftSize =
  | "widebody"
  | "narrowbody"
  | "regional"
  | "tactical"
  | "light";

export type MediaKind = "photo" | "illustration";

export type Difficulty = "manufacturer" | "family" | "model";

export type GameMode = "endless" | "timed" | "daily";

export type MediaFilter = "all" | "photo" | "illustration";

export type FleetFilter =
  | "all"
  | "commercial"
  | "widebody"
  | "narrowbody"
  | "regional"
  | "cargo"
  | "military"
  | "business"
  | "historic"
  | "Airbus"
  | "Boeing"
  | "Embraer"
  | "Bombardier";

export interface AircraftFacts {
  firstFlight: number;
  role: string;
  wingspanM: number;
  clue: string;
}

export interface Aircraft {
  id: string;
  icao: string;
  manufacturer: string;
  family: string;
  model: string;
  category: AircraftCategory;
  size: AircraftSize;
  facts: AircraftFacts;
}

export interface MediaAsset {
  id: string;
  aircraftId: string;
  kind: MediaKind;
  src: string;
  width: number;
  height: number;
  author: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  adapted?: boolean;
}

export interface AircraftDataset {
  generatedAt: string;
  aircraft: Aircraft[];
  media: MediaAsset[];
}

export interface DeckItem {
  aircraft: Aircraft;
  media: MediaAsset;
}

export interface MissedItem {
  aircraftId: string;
  mediaSrc: string;
  mediaKind: MediaKind;
  correctAnswer: string;
  userAnswer: string;
  model: string;
  manufacturer: string;
}

export interface LifeStats {
  gamesPlayed: number;
  totalCorrect: number;
  totalAnswered: number;
  bestStreak: number;
}

export interface DailyState {
  date: string;
  answers: boolean[];
  correctCount: number;
  missed: MissedItem[];
  completed: boolean;
  reported?: boolean;
}

export interface DailyStreak {
  current: number;
  lastDate: string;
}
