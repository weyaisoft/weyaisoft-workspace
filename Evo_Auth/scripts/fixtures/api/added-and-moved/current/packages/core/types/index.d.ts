export { createThing, type ThingOptions } from "./thing.js";
export type Mode = "a" | "b";
export declare class Store {
    get(key: string): string | null;
}
export declare const LIMIT = 10;
export declare const EXTRA_LIMIT = 20;
