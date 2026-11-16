import type { Helper } from "./helper.js";
/** Options for createThing. */
export interface ThingOptions<T = {}> {
    readonly name: string;
    readonly helper?: Helper;
    readonly size: number;
}
/** A thing, as createThing returns it; not exported from the entry point. */
interface Thing {
    readonly id: string;
}
export declare function createThing(options: ThingOptions): Thing;
export {};
