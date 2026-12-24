"use server";
/** Upload data: check a file, add its rows, or take an upload back. The rights and rules are in the service. */
import { run } from "@/lib/run-action";
import { checkUpload, importUpload, undoUpload } from "@/domain/upload";
import type { Mapping } from "@/domain/upload/kinds";
import { postUpload } from "@/domain/upload/records";

export async function checkUploadAction(kind: string, text: string, map: Mapping) { return run((c) => checkUpload(c, String(kind), String(text), map), { refresh: false }); }
export async function importUploadAction(kind: string, text: string, map: Mapping, file: string) { return run((c) => importUpload(c, String(kind), String(text), map, String(file))); }
export async function postUploadAction(id: number) { return run((c) => postUpload(c, Number(id))); }
export async function undoUploadAction(id: number) { return run((c) => undoUpload(c, Number(id))); }
