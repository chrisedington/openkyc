// A reader that writes far more than any four pages of text.
process.stdout.write(
  JSON.stringify({ status: 'read', pages: [Array.from({ length: 20_000 }, () => 'x'.repeat(200))] }),
);
