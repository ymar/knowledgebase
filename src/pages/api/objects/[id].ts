import type { APIRoute } from 'astro';
import {
  addTag, addToCollectionByName, changeType, completeTask, isTaskType, mergeTags, removeFromCollection, typeBelongsTo, createObject, findByTitle, getObject, getTypeById, removeTag, renameObject,
  saveProperties, setAliases, setPageLayout, setPageFolder, deleteFolder, isPageType, setObjectMeta, moveObjectToWorkspace, setPinned, setTypeTemplate, softDeleteObject,
} from '../../../lib/db';
import { parsePropertyForm } from '../../../lib/properties';
import { linkMention } from '../../../lib/unlinked';
import { COVER_PRESETS, cleanEmoji } from '../../../lib/media';
import { refreshWeblink } from '../../../lib/weblink-save';
import { MAX_UPLOAD_BYTES, storeFile } from '../../../lib/files';
import { TAG_TYPE_ID, relationIds } from '../../../lib/schema';
import { requestTimeZone, todayIn } from '../../../lib/format';

export const POST: APIRoute = async ({ params, request, redirect }) => {
  const id = params.id!;
  const object = await getObject(id);
  if (!object) return new Response('Not found', { status: 404 });
  const type = (await getTypeById(object.type_id))!;
  const back = (notice?: string) => redirect(`/o/${id}${notice ? `?notice=${encodeURIComponent(notice)}` : ''}`, 303);

  const form = await request.formData();
  const field = (k: string) => String(form.get(k) ?? '').trim();

  switch (form.get('_action')) {
    case 'rename':
      if (type.id !== 'type_day') await renameObject(id, field('title'));
      break;
    case 'set-icon': {
      const emoji = cleanEmoji(field('icon'));
      if (!emoji) return back('Pick an emoji as the icon.');
      await setObjectMeta(id, '_icon', emoji);
      break;
    }
    case 'remove-icon':
      await setObjectMeta(id, '_icon', null);
      break;
    case 'set-cover': {
      const file = form.get('file');
      if (file instanceof File && file.size > 0) {
        if (!file.type.startsWith('image/')) return back('A cover has to be an image.');
        if (file.size > MAX_UPLOAD_BYTES) return back('That image is larger than 25 MB.');
        await setObjectMeta(id, '_cover', await storeFile(file));
      } else if (COVER_PRESETS[field('preset')]) {
        await setObjectMeta(id, '_cover', field('preset'));
      }
      break;
    }
    case 'remove-cover':
      await setObjectMeta(id, '_cover', null);
      break;
    case 'move-workspace': {
      const target = field('typeId');
      if (!(await moveObjectToWorkspace(id, field('ws'), target))) return back('That type is not available in the other workspace.');
      // Opening it switches to its new workspace.
      return redirect(`/o/${id}?notice=${encodeURIComponent('Moved. Links to and from the old workspace were removed.')}`, 303);
    }
    case 'set-layout': {
      if (!isPageType(type.id)) break;
      const r = await setPageLayout(id, field('layout'));
      if (r === 'has-pages') return back('Move the pages out of this folder first, or delete the folder.');
      if (r === 'bad') return back('Pick one of the layouts.');
      return back(`Layout is now ${field('layout')}.`);
    }
    case 'set-folder': {
      if (!isPageType(type.id)) break;
      if (!(await setPageFolder(id, field('folder') || null))) return back('That folder is not available.');
      break;
    }
    case 'delete-folder': {
      if (!isPageType(type.id)) break;
      const n = await deleteFolder(id);
      return redirect(`/t/${type.slug}?notice=${encodeURIComponent(n ? `Folder deleted. ${n} page${n === 1 ? '' : 's'} moved out.` : 'Folder deleted.')}`, 303);
    }
    case 'refresh-link':
      if (!(await refreshWeblink(id))) return back('This object has no web address to refresh.');
      return back('Preview refreshed.');
    case 'add-context': {
      // Link this task to another object (its Context), e.g. "Link existing task" on a note.
      if (!isTaskType(type.id)) return back('Only tasks have a Context.');
      const target = await getObject(field('objectId'));
      const to = field('back');
      const done = (notice?: string) => redirect(`${/^\/[a-z]/.test(to) ? to : `/o/${id}`}${notice ? `?notice=${encodeURIComponent(notice)}` : ''}`, 303);
      if (!target || target.workspace_id !== object.workspace_id || target.id === id) return done('That can’t be linked.');
      const current = relationIds(object.properties.context);
      if (!current.includes(target.id)) {
        await saveProperties(id, type.properties, { ...object.properties, context: [...current, target.id] });
      }
      return done();
    }
    case 'set-aliases':
      if (type.id !== 'type_day') await setAliases(id, String(form.get('aliases') ?? ''));
      break;
    case 'properties': {
      const values = parsePropertyForm(type.properties, form);
      await saveProperties(id, type.properties, values);
      // Ticking Done in the form behaves like the task list: recurrence and completion date.
      if (isTaskType(type.id) && 'done' in values && (values.done === true) !== (object.properties.done === true)) {
        await completeTask(id, values.done === true, todayIn(requestTimeZone(request)));
      }
      break;
    }
    case 'template':
      await setTypeTemplate(type.id, object.content);
      return back(`New ${type.name.toLowerCase()} objects will start with this document.`);
    case 'clear-template':
      await setTypeTemplate(type.id, []);
      break;
    case 'pin':
    case 'unpin':
      await setPinned(id, form.get('_action') === 'pin');
      break;
    case 'add-tag': {
      const title = field('tag').replace(/^#/, '');
      if (!title || type.id === TAG_TYPE_ID) break;
      const ws = object.workspace_id;
      const tagId = (await findByTitle(ws, TAG_TYPE_ID, title)) ?? (await createObject({ workspaceId: ws, typeId: TAG_TYPE_ID, title }));
      await addTag(id, tagId);
      break;
    }
    case 'add-collection': {
      const name = field('collection').slice(0, 80);
      if (name) await addToCollectionByName(object, name);
      break;
    }
    case 'remove-collection':
      await removeFromCollection(id, field('collectionId'));
      break;
    case 'remove-tag':
      await removeTag(id, field('tagId'));
      break;
    case 'change-type': {
      const target = await getTypeById(field('typeId'));
      if (!target || target.id === type.id || target.id === 'type_day' || type.id === 'type_day' || !typeBelongsTo(target, object.workspace_id) || !target.enabled) {
        return new Response('Cannot change to that type', { status: 400 });
      }
      const dropped = (await changeType(id, object.properties, target.id, target.properties))
        .map((k) => type.properties.find((d) => d.key === k)?.label ?? k);
      return back(dropped.length ? `Changed to ${target.name}. Removed: ${dropped.join(', ')}.` : `Changed to ${target.name}.`);
    }
    case 'link-mention':
      if (!(await linkMention(object, field('source')))) return back('That mention is no longer there.');
      break;
    case 'merge-tag': {
      if (type.id !== TAG_TYPE_ID) break;
      const into = field('into');
      try {
        await mergeTags(id, into);
      } catch (e) {
        return back((e as Error).message);
      }
      return redirect(`/o/${into}?notice=${encodeURIComponent(`Merged #${object.title} into this tag.`)}`, 303);
    }
    case 'delete':
      await softDeleteObject(id);
      return redirect(type.id === 'type_day' ? '/' : `/t/${type.slug}`, 303);
    default:
      return new Response('Bad action', { status: 400 });
  }
  return back();
};
