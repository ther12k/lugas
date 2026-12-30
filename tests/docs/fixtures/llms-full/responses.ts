import { empty, json, problem, redirect, text } from "lugas";

export const responses = [
  json(200, { data: "..." }), // application/json
  text(200, "hello"), // text/plain
  empty(204), // no content
  problem(404, { title: "Not found", code: "NOT_FOUND" }),
  redirect("/other"), // 302
];
