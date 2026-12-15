import { Extension } from '@tiptap/core';
import { NodeSelection, Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** An editor fragment already contains the image; uploading its file again duplicates it. */
export function hasEditorImageFragment(data: Pick<DataTransfer, 'getData'> | null) {
  const html = data?.getData('text/html') || '';
  return /\bdata-pm-slice\s*=/.test(html) && /<img\b/i.test(html);
}

function imageClipboard(view: EditorView, event: ClipboardEvent, cut: boolean, failed: () => void) {
  if (!view.editable || view.state.selection.empty || !event.clipboardData) return false;
  const slice = view.state.selection.content();
  let hasImage = false;
  slice.content.descendants(node => { if (node.type.name === 'image') hasImage = true; });
  if (!hasImage) return false;
  // Keep the image if the browser refuses clipboard access. Never delete before writing it.
  event.preventDefault();
  try {
    const { dom, text } = view.serializeForClipboard(slice);
    event.clipboardData.clearData();
    event.clipboardData.setData('text/html', dom.innerHTML);
    event.clipboardData.setData('text/plain', text);
  } catch {
    failed();
    return true;
  }
  if (cut) view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'));
  return true;
}

/** Make a clicked image an editor selection, including after activating an inline editor. */
export const ImageClipboard = Extension.create<{ onFailure: () => void }>({
  name: 'imageClipboard',
  priority: 1000,
  addOptions() { return { onFailure: () => {} }; },
  addProseMirrorPlugins() {
    const failed = this.options.onFailure;
    return [new Plugin({ props: {
      handleClickOn(view, _pos, node, nodePos, _event, direct) {
        if (!view.editable || !direct || node.type.name !== 'image') return false;
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, nodePos)));
        view.focus();
        return true;
      },
      handleDOMEvents: {
        copy: (view, event) => imageClipboard(view, event, false, failed),
        cut: (view, event) => imageClipboard(view, event, true, failed),
      },
    } })];
  },
});
