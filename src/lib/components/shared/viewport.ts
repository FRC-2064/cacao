import { MediaQuery } from 'svelte/reactivity';

// Match the breakpoint where DataGrid switches to stacked rows.
export const phone = new MediaQuery('(width < 768px)');
