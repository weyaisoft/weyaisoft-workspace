import type { Helper } from "./helper.js";
/**
 * Options for createThing, reworded.
 */
export interface ThingOptions {
    // the name
    readonly   name :  string;
    readonly helper?: Helper;
}
/** A thing, as createThing returns it; not exported from the entry point. */
interface Thing {
    readonly id: string;
}
export declare function createThing(options: ThingOptions): Thing;
export {};
