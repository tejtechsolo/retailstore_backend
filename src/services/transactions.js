// Every callback loads or creates its own documents. Driver retries run the
// callback anew without Mongoose resetting stale embedded document internals.
export async function runTransaction(connection, fn) {
  const session = await connection.startSession();
  try {
    return await session.withTransaction(() => fn(session), {
      readPreference:"primary", readConcern:{level:"snapshot"}, writeConcern:{w:"majority"}
    });
  } finally {
    await session.endSession();
  }
}
