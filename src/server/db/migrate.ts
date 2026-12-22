import { closeDatabase, getDatabase } from './database.ts';
import { ScraperRepository } from './scraperRepository.ts';

const db = getDatabase();
const repo = new ScraperRepository(db);
repo.seedDefaultsIfEmpty();

const sources = repo.listSources();
console.log(`Database migrations verified. Active scraper sources: ${sources.length}`);
closeDatabase();
