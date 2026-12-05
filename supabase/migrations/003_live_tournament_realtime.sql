-- Live Kumite Tournament Scorecard, Server-Synced Timer & Supabase Realtime Policies

-- 1. Add match start/pause lifecycle & server-timestamp timer columns
ALTER TABLE public.tournament_matches ADD COLUMN IF NOT EXISTS started_at TEXT NOT NULL DEFAULT '';
ALTER TABLE public.tournament_matches ADD COLUMN IF NOT EXISTS paused_at TEXT NOT NULL DEFAULT '';

ALTER TABLE public.tournament_match_scores ADD COLUMN IF NOT EXISTS timer_state TEXT NOT NULL DEFAULT 'Idle';
ALTER TABLE public.tournament_match_scores ADD COLUMN IF NOT EXISTS timer_started_at TEXT NOT NULL DEFAULT '';

-- 2. Upgrade status/timer CHECK constraints idempotently
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'tournament_matches_status_check'
          AND conrelid = 'public.tournament_matches'::regclass
    ) THEN
        ALTER TABLE public.tournament_matches DROP CONSTRAINT tournament_matches_status_check;
    END IF;
    ALTER TABLE public.tournament_matches
        ADD CONSTRAINT tournament_matches_status_check
        CHECK (status IN ('Scheduled', 'Live', 'Paused', 'Completed', 'Bye'));

    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'tournament_match_scores_timer_state_check'
          AND conrelid = 'public.tournament_match_scores'::regclass
    ) THEN
        ALTER TABLE public.tournament_match_scores DROP CONSTRAINT tournament_match_scores_timer_state_check;
    END IF;
    ALTER TABLE public.tournament_match_scores
        ADD CONSTRAINT tournament_match_scores_timer_state_check
        CHECK (timer_state IN ('Idle', 'Running', 'Paused', 'Finished'));
END $$;

-- 3. Enable Supabase Realtime publication on public tournament tables
DO $$
DECLARE
    tbl TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH tbl IN ARRAY ARRAY[
            'tournaments',
            'tournament_participants',
            'tournament_rounds',
            'tournament_matches',
            'tournament_match_scores',
            'tournament_match_results',
            'tournament_history',
            'tournament_leaderboard'
        ]
        LOOP
            EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL;', tbl);
            IF NOT EXISTS (
                SELECT 1
                FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime'
                  AND schemaname = 'public'
                  AND tablename = tbl
            ) THEN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
            END IF;
        END LOOP;
    END IF;
END $$;

-- 4. Grant read-only SELECT & scoped RLS for published tournaments (private PII tables stay locked)
GRANT SELECT ON TABLE
    public.tournaments,
    public.tournament_participants,
    public.tournament_rounds,
    public.tournament_matches,
    public.tournament_match_scores,
    public.tournament_match_results,
    public.tournament_history,
    public.tournament_leaderboard
TO anon, authenticated;

DO $$
BEGIN
    -- tournaments
    DROP POLICY IF EXISTS public_read_published_tournaments ON public.tournaments;
    CREATE POLICY public_read_published_tournaments
        ON public.tournaments FOR SELECT
        TO anon, authenticated
        USING (is_published = 1 AND is_enabled = 1);

    -- tournament_participants
    DROP POLICY IF EXISTS public_read_published_participants ON public.tournament_participants;
    CREATE POLICY public_read_published_participants
        ON public.tournament_participants FOR SELECT
        TO anon, authenticated
        USING (
            EXISTS (
                SELECT 1 FROM public.tournaments t
                WHERE t.id = tournament_id AND t.is_published = 1 AND t.is_enabled = 1
            )
        );

    -- tournament_rounds
    DROP POLICY IF EXISTS public_read_published_rounds ON public.tournament_rounds;
    CREATE POLICY public_read_published_rounds
        ON public.tournament_rounds FOR SELECT
        TO anon, authenticated
        USING (
            EXISTS (
                SELECT 1 FROM public.tournaments t
                WHERE t.id = tournament_id AND t.is_published = 1 AND t.is_enabled = 1
            )
        );

    -- tournament_matches
    DROP POLICY IF EXISTS public_read_published_matches ON public.tournament_matches;
    CREATE POLICY public_read_published_matches
        ON public.tournament_matches FOR SELECT
        TO anon, authenticated
        USING (
            EXISTS (
                SELECT 1 FROM public.tournaments t
                WHERE t.id = tournament_id AND t.is_published = 1 AND t.is_enabled = 1
            )
        );

    -- tournament_match_scores
    DROP POLICY IF EXISTS public_read_published_match_scores ON public.tournament_match_scores;
    CREATE POLICY public_read_published_match_scores
        ON public.tournament_match_scores FOR SELECT
        TO anon, authenticated
        USING (
            EXISTS (
                SELECT 1
                FROM public.tournament_matches tm
                JOIN public.tournaments t ON t.id = tm.tournament_id
                WHERE tm.id = match_id AND t.is_published = 1 AND t.is_enabled = 1
            )
        );

    -- tournament_match_results
    DROP POLICY IF EXISTS public_read_published_match_results ON public.tournament_match_results;
    CREATE POLICY public_read_published_match_results
        ON public.tournament_match_results FOR SELECT
        TO anon, authenticated
        USING (
            EXISTS (
                SELECT 1 FROM public.tournaments t
                WHERE t.id = tournament_id AND t.is_published = 1 AND t.is_enabled = 1
            )
        );

    -- tournament_history
    DROP POLICY IF EXISTS public_read_published_history ON public.tournament_history;
    CREATE POLICY public_read_published_history
        ON public.tournament_history FOR SELECT
        TO anon, authenticated
        USING (is_published = 1);

    -- tournament_leaderboard
    DROP POLICY IF EXISTS public_read_leaderboard ON public.tournament_leaderboard;
    CREATE POLICY public_read_leaderboard
        ON public.tournament_leaderboard FOR SELECT
        TO anon, authenticated
        USING (true);
END $$;
