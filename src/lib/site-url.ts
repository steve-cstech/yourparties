/** The public origin app-built links use; localhost when unset (dev, tests). */
export const siteUrl = () => process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
