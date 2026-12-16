/* global module */
module.exports = async function createScene(db, name) {
  const { rows: [{ id }] } = await db.query('insert into scenes(name) values ($1) returning id', [name]);
  const { rows: [{ id: objectId }] } = await db.query(
    'insert into scene_objects(name) values ($1) returning id', [name]);
  const rootNodeId = -id;
  await db.query('insert into tree_nodes(id, scene_id, scene_object_id) values ($1, $2, $3)',
    [rootNodeId, id, objectId]);
  await db.query('update scenes set root_node_id = $1 where id = $2', [rootNodeId, id]);
  return { id, rootNodeId, name, objectId };
};
