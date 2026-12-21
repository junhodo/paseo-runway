import type { PluginHandlerContext } from "@getpaseo/plugin/server";

/**
 * The daemon API handed to server plugins. Taken from the SDK rather than imported from
 * `@getpaseo/client`: Paseo 0.22+ refuses to build a plugin whose type imports name a
 * package it does not provide, and marketplace installs have no node_modules.
 */
export type PaseoApi = PluginHandlerContext["paseo"];
