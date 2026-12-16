// The API side of to-dos done by data (migration 009, rules in web/todo-links.ts): each to-do row the screens get
// carries `need` ({ what, button, path }) when it is done by saving a visit or a drawing, so the app needs no copy of
// TODO_NEEDS.
import { TODO_NEEDS, type TodoNeed } from '../todo-links.ts';

export { TODO_DATA_COLUMNS, linkTodo } from '../todo-links.ts';

export const withNeed = <T extends { needs?: string | null }>(x: T): T & { need: TodoNeed | null } =>
  ({ ...x, need: (x.needs && TODO_NEEDS[x.needs]) || null });
