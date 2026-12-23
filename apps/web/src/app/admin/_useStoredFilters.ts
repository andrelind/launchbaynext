import { useCallback, useLayoutEffect, useState } from 'react';

/**
 * List-page filters that survive navigating to a detail page and back, for the rest of the browser session.
 * Saved filters are restored after mount, so the server render and hydration use the defaults; `ready`
 * turns true once they are restored, so fetch only then.
 */
export function useStoredFilters<T extends Record<string, unknown>>(key: string, defaults: T) {
    const storageKey = `admin-filters:${key}`;
    const [filters, setFilters] = useState<T>(defaults);
    const [ready, setReady] = useState(false);

    useLayoutEffect(() => {
        try {
            const saved = sessionStorage.getItem(storageKey);
            if (saved) setFilters(current => ({ ...current, ...JSON.parse(saved) }));
        } catch {
            // Unreadable or blocked storage: keep the defaults.
        }
        setReady(true);
    }, [storageKey]);

    const setFilter = useCallback(
        <K extends keyof T>(name: K, value: T[K]) => {
            setFilters(current => {
                const next = { ...current, [name]: value };
                try {
                    sessionStorage.setItem(storageKey, JSON.stringify(next));
                } catch {
                    // Not persisting is fine, the filter still applies.
                }
                return next;
            });
        },
        [storageKey],
    );

    return { filters, setFilter, ready };
}
