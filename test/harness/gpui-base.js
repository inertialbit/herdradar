// The fake of `gpui-base`: only what herdradar imports. A ScrollHandle keeps the scroll_to_item
// requests it was given (`asked`).
export const ScrollHandle = {
  new() {
    const asked = [];
    return {
      asked,
      scroll_to_item(index) {
        asked.push(index);
      },
      offset: () => ({ x: 0, y: 0 }),
      content_size: () => ({ width: 0, height: 0 }),
      viewport_size: () => ({ width: 0, height: 0 }),
      release: () => true,
    };
  },
};
