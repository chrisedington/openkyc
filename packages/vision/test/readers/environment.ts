// A reader that answers with the names of the environment variables it was given.
process.stdout.write(JSON.stringify({ status: 'read', pages: [Object.keys(process.env)] }));
