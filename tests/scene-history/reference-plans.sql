-- Run in psql against a migrated database. Only a session-local copy is modified.
SELECT indexdef FROM pg_indexes WHERE tablename = 'tree_nodes';
CREATE TEMP TABLE reference_plan_nodes (LIKE tree_nodes INCLUDING DEFAULTS);
INSERT INTO reference_plan_nodes(id, scene_id, root_scene_id)
SELECT n, 10000 + n / 100, CASE WHEN n % 10 = 0 THEN 1 + (n / 10) % 1000 END
FROM generate_series(1, 100000) n;
ANALYZE reference_plan_nodes;
-- Warm pages before measuring a single changed definition and a wider frontier.
SELECT count(*) FROM reference_plan_nodes;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM reference_plan_nodes WHERE root_scene_id = 42;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM reference_plan_nodes WHERE root_scene_id IN (1,2,3,4,5,6,7,8,9,10);
CREATE INDEX reference_plan_placement ON reference_plan_nodes(root_scene_id) WHERE root_scene_id IS NOT NULL;
SELECT pg_size_pretty(pg_relation_size('reference_plan_placement'));
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM reference_plan_nodes WHERE root_scene_id = 42;
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM reference_plan_nodes WHERE root_scene_id IN (1,2,3,4,5,6,7,8,9,10);
