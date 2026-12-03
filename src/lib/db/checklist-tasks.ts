import type { PropertyValue } from '../schema';
import { checklistItemsToMentions, openChecklistItems, type Block, type MentionProps } from '../doc';
import { parseTaskTitle } from '../task-logic';
import { createObject, getObject } from './objects';
import { saveProperties } from './objects';
import { saveContent } from './links';
import { getTypeById } from './types';
import { taskTypeIdFor } from './tasks';


/**
 * Turns open checklist items of a note into Tasks (all of them, or the given block ids). The task gets the note as
 * Context (on a daily note: that day as its Date), the title syntax ("!! friday 2h") works, and the item in the note
 * becomes a link to the task, so nothing is lost and nothing is counted twice. Returns how many were made.
 */
export async function checklistToTasks(objectId: string, today: string, blockIds?: string[]): Promise<number> {
  const source = await getObject(objectId);
  if (!source) return 0;
  const taskTypeId = await taskTypeIdFor(source.workspace_id);
  const taskType = taskTypeId ? await getTypeById(taskTypeId) : null;
  if (!taskType || source.type_id === taskType.id) return 0;
  const blocks = (source.content as Block[]) ?? [];
  const items = openChecklistItems(blocks).filter((i) => !blockIds || blockIds.includes(i.blockId));
  const made: Record<string, MentionProps> = {};
  for (const item of items) {
    const parsed = parseTaskTitle(item.text, today);
    const properties: Record<string, PropertyValue> = {};
    if (parsed.priority) properties.priority = parsed.priority;
    if (parsed.time) properties.time = parsed.time;
    if (parsed.estimate && taskType.properties.some((p) => p.key === 'estimate')) properties.estimate = parsed.estimate;
    if (source.type_id === 'type_day') properties.date = parsed.date ?? source.title;
    else {
      properties.context = [source.id];
      if (parsed.date) properties.date = parsed.date;
    }
    const id = await createObject({ workspaceId: source.workspace_id, typeId: taskType.id, title: parsed.title || item.text, properties });
    if (properties.context) await saveProperties(id, taskType.properties, properties);
    made[item.blockId] = { id, title: parsed.title || item.text, typeId: taskType.id };
  }
  const next = checklistItemsToMentions(blocks, made);
  if (next) await saveContent(source.id, next);
  return Object.keys(made).length;
}
