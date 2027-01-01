import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

// Donors moved to Sponsors. Keeps old links and bookmarks working.
export const load: PageLoad = ({ url }) => {
  if (url.searchParams.get('view') === 'donors') redirect(307, '/sponsors?view=donors');
};
