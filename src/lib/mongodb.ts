import { serverEnv } from "@/lib/server-env";
import { MongoClient, type Collection, type Db, type Document } from "mongodb";

const MONGODB_DB = process.env.MONGODB_DB?.trim() || "animevision";

const CONNECT_TIMEOUT_MS = 8_000;

type MongoCache = { client: MongoClient; db: Db; indexesReady: boolean; indexesPromise?: Promise<void> };

declare global {
  // eslint-disable-next-line no-var
  var __animevisionMongo: MongoCache | undefined;
  // eslint-disable-next-line no-var
  var __animevisionMongoPromise: Promise<MongoCache> | undefined;
}

/**
 * Cinq collections seulement. Plusieurs familles de documents cohabitent dans
 * la même collection, distinguées par leur champ `kind` (voir `scopedCollection`).
 */
export const COLLECTIONS = {
  /** Annonces, état de la veille, mise en page d'accueil, sources, IP bloquées. */
  accueil: "accueil",
  /** Fiches catalogue, inventaire d'import, repères IntroDB, popularité de recherche. */
  catalogue: "catalogue",
  /** Comptes utilisateurs, sessions, accusés de lecture des annonces. */
  comptes: "comptes",
  /** Fiches mangas et métadonnées des scans. */
  mangas: "mangas",
  /** Salles de visionnage groupé. */
  watchParties: "watchParties",
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

/** Types de documents rangés dans les collections partagées. */
export const KINDS = {
  annonce: "annonce",
  veille: "veille",
  homeLayout: "homeLayout",
  source: "source",
  avatar: "avatar",
  ipBlock: "ipBlock",
  dmcaReport: "dmcaReport",
  contentRequest: "contentRequest",
  anime: "anime",
  catalogueImport: "catalogueImport",
  catalogueExclusion: "catalogueExclusion",
  introdb: "introdb",
  marker: "marker",
  searchPopularity: "searchPopularity",
  user: "user",
  session: "session",
  noticeReceipt: "noticeReceipt",
  manga: "manga",
  mangaScan: "mangaScan",
} as const;

export type Kind = (typeof KINDS)[keyof typeof KINDS];

/**
 * Accès à une famille de documents dans une collection partagée.
 * Le champ `kind` est ajouté automatiquement aux filtres, aux documents
 * insérés et aux pipelines d'agrégation.
 */
export function scopedCollection<T extends Document = Document>(
  db: Db,
  name: CollectionName,
  kind: Kind,
): Collection<T> {
  const raw = db.collection<Document>(name);
  const withKind = (filter?: Document) => ({ ...(filter ?? {}), kind });
  const wrapCursor = (cursor: any): any =>
    new Proxy(cursor, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const result = value.apply(target, args);
          return result === target ? wrapCursor(target) : result;
        };
      },
    });
  const wrapBulk = (op: any) => {
    if (!op || typeof op !== "object") return op;
    if (op.insertOne?.document) {
      return { ...op, insertOne: { ...op.insertOne, document: { ...op.insertOne.document, kind } } };
    }
    for (const key of ["updateOne", "updateMany", "replaceOne", "deleteOne", "deleteMany"]) {
      if (op[key]) {
        const spec = { ...op[key], filter: withKind(op[key].filter) };
        if (key === "replaceOne" && spec.replacement) spec.replacement = { ...spec.replacement, kind };
        return { ...op, [key]: spec };
      }
    }
    return op;
  };

  const api = {
    find: (filter?: Document, options?: unknown) => wrapCursor(raw.find(withKind(filter), options as never)),
    findOne: (filter?: Document, options?: unknown) => raw.findOne(withKind(filter), options as never),
    findOneAndUpdate: (filter: unknown, update: unknown, options?: unknown) =>
      raw.findOneAndUpdate(withKind(filter as Document), update as never, options as never),
    findOneAndDelete: (filter: unknown, options?: unknown) =>
      raw.findOneAndDelete(withKind(filter as Document), options as never),
    insertOne: (doc: unknown, options?: unknown) => raw.insertOne({ ...(doc as Document), kind }, options as never),
    insertMany: (docs: unknown[], options?: unknown) =>
      raw.insertMany(docs.map((doc) => ({ ...(doc as Document), kind })), options as never),
    updateOne: (filter: unknown, update: unknown, options?: unknown) =>
      raw.updateOne(withKind(filter as Document), update as never, options as never),
    updateMany: (filter: unknown, update: unknown, options?: unknown) =>
      raw.updateMany(withKind(filter as Document), update as never, options as never),
    replaceOne: (filter: unknown, replacement: unknown, options?: unknown) =>
      raw.replaceOne(withKind(filter as Document), { ...(replacement as Document), kind }, options as never),
    deleteOne: (filter: unknown, options?: unknown) => raw.deleteOne(withKind(filter as Document), options as never),
    deleteMany: (filter: unknown, options?: unknown) => raw.deleteMany(withKind(filter as Document), options as never),
    countDocuments: (filter?: unknown, options?: unknown) =>
      raw.countDocuments(withKind(filter as Document), options as never),
    estimatedDocumentCount: () => raw.countDocuments({ kind }),
    distinct: (field: string, filter?: unknown, options?: unknown) =>
      raw.distinct(field, withKind(filter as Document), options as never),
    aggregate: (pipeline: unknown[], options?: unknown) =>
      wrapCursor(raw.aggregate([{ $match: { kind } }, ...(pipeline ?? [])], options as never)),
    bulkWrite: (ops: unknown[], options?: unknown) => raw.bulkWrite((ops ?? []).map(wrapBulk), options as never),
    createIndex: (spec: unknown, options?: unknown) => raw.createIndex(spec as never, options as never),
  };
  return api as unknown as Collection<T>;
}

/**
 * Connexion MongoDB unique et réutilisée (évite d'ouvrir un pool à chaque requête
 * pendant le hot-reload de `next dev`).
 */
export async function getDb(): Promise<Db> {
  const uri = serverEnv("MONGODB_URI")?.trim();
  if (!uri) {
    throw new Error(
      "Configuration MongoDB manquante : définissez MONGODB_URI dans .env.local, puis redémarrez Next.js.",
    );
  }

  if (!globalThis.__animevisionMongo) {
    if (!globalThis.__animevisionMongoPromise) {
      globalThis.__animevisionMongoPromise = (async () => {
        const client = new MongoClient(uri, {
          serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS,
          maxPoolSize: 10,
          retryWrites: true,
        });
        try {
          await client.connect();
          const cache: MongoCache = { client, db: client.db(MONGODB_DB), indexesReady: false };
          globalThis.__animevisionMongo = cache;
          return cache;
        } catch (error) {
          await client.close().catch(() => undefined);
          throw connectionError(error);
        }
      })().finally(() => { globalThis.__animevisionMongoPromise = undefined; });
    }
    await globalThis.__animevisionMongoPromise;
  }

  const cache = globalThis.__animevisionMongo;
  if (!cache) throw new Error("La connexion MongoDB n’a pas pu être initialisée.");

  if (!cache.indexesReady) {
    if (!cache.indexesPromise) {
      cache.indexesPromise = ensureIndexes(cache.db).then(() => { cache.indexesReady = true; });
    }
    await cache.indexesPromise;
  }

  return cache.db;
}

async function ensureIndexes(db: Db): Promise<void> {
  const safely = (work: Promise<unknown>, label: string) =>
    work.catch((error: { message?: string }) => console.error(`[mongo] index ${label}:`, error.message));
  const comptes = db.collection(COLLECTIONS.comptes);
  const accueil = db.collection(COLLECTIONS.accueil);
  const mangas = db.collection(COLLECTIONS.mangas);

  await Promise.all([
    safely(
      db.collection(COLLECTIONS.watchParties).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "watch_party_ttl" }),
      "watchParties.ttl",
    ),
    safely(
      comptes.createIndex({ email: 1 }, { unique: true, name: "email_unique", partialFilterExpression: { kind: KINDS.user } }),
      "comptes.email",
    ),
    safely(
      comptes.createIndex({ tokenHash: 1 }, { unique: true, name: "token_unique", partialFilterExpression: { kind: KINDS.session } }),
      "comptes.tokenHash",
    ),
    safely(
      comptes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "session_ttl" }),
      "comptes.ttl",
    ),
    safely(comptes.createIndex({ userId: 1 }, { name: "sessions_user" }), "comptes.userId"),
    safely(
      accueil.createIndex({ kind: 1, active: 1, createdAt: -1 }, { name: "annonces_active" }),
      "accueil.annonces",
    ),
    safely(
      accueil.createIndex({ kind: 1, provider: 1 }, { unique: true, name: "source_provider", partialFilterExpression: { kind: KINDS.source } }),
      "accueil.sources",
    ),
    safely(accueil.createIndex({ kind: 1, linkedUserId: 1 }, { name: "ipblocks_user" }), "accueil.ipBlocks"),
    safely(accueil.createIndex({ kind: 1, status: 1, createdAt: -1 }, { name: "dmca_status_created", partialFilterExpression: { kind: KINDS.dmcaReport } }), "accueil.dmca"),
    safely(accueil.createIndex({ kind: 1, id: 1 }, { name: "catalogue_exclusion_id", partialFilterExpression: { kind: KINDS.catalogueExclusion } }), "accueil.catalogueExclusion"),
    safely(mangas.createIndex({ kind: 1, slug: 1 }, { name: "mangas_slug" }), "mangas.slug"),
    safely(mangas.createIndex({ kind: 1, lastChapterAddedAt: 1 }, { name: "mangas_scan_activity" }), "mangas.scanActivity"),
  ]);

  // Index du catalogue (volumineux) : leur construction ne doit jamais retarder
  // la première requête servie.
  const catalogue = db.collection(COLLECTIONS.catalogue);
  const animeOnly = { partialFilterExpression: { kind: KINDS.anime } };
  void Promise.all([
    // Accès par type de document (fiches anime, inventaire, repères IntroDB…)
    // sans parcourir toute la collection.
    safely(catalogue.createIndex({ kind: 1 }, { name: "catalogue_kind" }), "catalogue.kind"),
    safely(
      catalogue.createIndex({ id: 1 }, { unique: true, name: "catalogue_import_id", partialFilterExpression: { kind: KINDS.anime, id: { $type: "string" } } }),
      "catalogue.id",
    ),
    safely(catalogue.createIndex({ animeSamaSlug: 1 }, { name: "catalogue_animesama_slug", ...animeOnly }), "catalogue.animeSamaSlug"),
    safely(catalogue.createIndex({ miawSlug: 1 }, { name: "catalogue_miaw_slug", ...animeOnly }), "catalogue.miawSlug"),
    safely(catalogue.createIndex({ dessinAnimeSlug: 1 }, { name: "catalogue_dessinanime_slug", ...animeOnly }), "catalogue.dessinAnimeSlug"),
    safely(catalogue.createIndex({ title: 1 }, { name: "catalogue_title", ...animeOnly }), "catalogue.title"),
    safely(catalogue.createIndex({ originalTitle: 1 }, { name: "catalogue_originalTitle", ...animeOnly }), "catalogue.originalTitle"),
    safely(catalogue.createIndex({ "titles.fr": 1 }, { name: "catalogue_titles_fr", ...animeOnly }), "catalogue.titles.fr"),
    // Accueil : lectures bornées triées par note, activité ou date d'ajout.
    safely(catalogue.createIndex({ kind: 1, tmdbRating: -1, popularite: -1, id: 1 }, { name: "catalogue_home_rating", ...animeOnly }), "catalogue.homeRating"),
    safely(catalogue.createIndex({ kind: 1, sourceActivityAt: -1, id: 1 }, { name: "catalogue_home_activity", ...animeOnly }), "catalogue.homeActivity"),
    safely(catalogue.createIndex({ kind: 1, createdAt: -1, id: 1 }, { name: "catalogue_home_created", ...animeOnly }), "catalogue.homeCreated"),
    safely(catalogue.createIndex({ retryAt: 1 }, { name: "catalogue_import_retry", partialFilterExpression: { kind: KINDS.catalogueImport } }), "catalogue.importRetry"),
    safely(catalogue.createIndex({ count: -1 }, { name: "catalogue_search_popularity", partialFilterExpression: { kind: KINDS.searchPopularity } }), "catalogue.searchPopularity"),
  ]);
}

function connectionError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  const details = message
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/gi, "<URI MongoDB masquée>")
    .replace(/(password|pwd)=([^&\s]+)/gi, "$1=<masqué>");

  if (/Server selection timed out|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ENETUNREACH/i.test(message)) {
    return new Error(
      `Connexion MongoDB impossible après ${CONNECT_TIMEOUT_MS} ms. Vérifiez que MONGODB_URI est valide, que le cluster Atlas est actif et que son accès réseau autorise votre IP. Détail : ${details}`,
      { cause: error },
    );
  }

  return new Error(`Échec de la connexion MongoDB. Vérifiez MONGODB_URI et les droits du compte MongoDB. Détail : ${details}`, { cause: error });
}
