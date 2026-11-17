import type { Helper } from "./helper.js";
/** Options for createThing. */
export interface ThingOptions {
    readonly name: string;
    readonly helper?: Helper;
}
/** A thing, as createThing returns it; not exported from the entry point. */
interface Thing {
    readonly id: string;
    readonly at: number;
}
export declare function createThing(options: ThingOptions): Thing;
export {};
