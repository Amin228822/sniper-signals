#!/usr/bin/env node
/**
 * Синхронизировать state/state.json с репозиторием (шаг «Save state» в workflow,
 * а также ручной запуск: GH_TOKEN=... node src/state-push.mjs).
 * Ошибки не валят job: состояние — не критичный артефакт для завершения шага.
 */
import { commitState } from "./statecommit.mjs";

const ok = await commitState({ log: console.log });
console.log(ok ? "[state] ok" : "[state] не удалось синхронизировать state");
process.exit(0);
