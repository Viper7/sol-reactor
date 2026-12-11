import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";

export const DEFAULT_PROGRAM_ID = "11111111111111111111111111111111";
export const SOL_REACTOR_PROGRAM_ID_PLACEHOLDER =
  "ReacTor111111111111111111111111111111111111";

/**
 * Derives the GlobalConfig, Vault, and UserMiner PDAs matching programs/sol_reactor/src/lib.rs
 */
export function deriveReactorPdas(programId: PublicKey, userPubkey?: PublicKey) {
  const [globalConfig] = PublicKey.findProgramAddressSync(
    [Buffer.from("global_config")],
    programId
  );
  const [vault] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault")],
    programId
  );
  const userMiner = userPubkey
    ? PublicKey.findProgramAddressSync(
        [Buffer.from("user_miner"), userPubkey.toBuffer()],
        programId
      )[0]
    : null;

  return { globalConfig, vault, userMiner };
}

/**
 * Computes Anchor 8-byte instruction discriminator via Web Crypto SHA-256("global:<snake_name>")
 */
export async function anchorDiscriminator(ixSnakeName: string): Promise<Uint8Array> {
  const enc = new TextEncoder().encode(`global:${ixSnakeName}`);
  const digest = await crypto.subtle.digest("SHA-256", enc);
  return new Uint8Array(digest).slice(0, 8);
}

/**
 * Builds a raw Anchor instruction for deploy_cores(lamports: u64) ready to sign with any Solana Wallet Adapter
 * once the user deploys programs/sol_reactor/src/lib.rs to Devnet/Mainnet.
 */
export async function buildDeployCoresTx(params: {
  connection: Connection;
  programId: PublicKey;
  user: PublicKey;
  treasury: PublicKey;
  lamports: bigint;
  referrerMiner?: PublicKey | null;
}): Promise<Transaction> {
  const { connection, programId, user, treasury, lamports, referrerMiner } = params;
  const { globalConfig, vault, userMiner } = deriveReactorPdas(programId, user);
  if (!userMiner) throw new Error("Missing userMiner PDA");

  const disc = await anchorDiscriminator("deploy_cores");
  const data = new Uint8Array(16);
  data.set(disc, 0);
  new DataView(data.buffer).setBigUint64(8, lamports, true);

  const keys = [
    { pubkey: user, isSigner: true, isWritable: true },
    { pubkey: globalConfig, isSigner: false, isWritable: true },
    { pubkey: vault, isSigner: false, isWritable: true },
    { pubkey: treasury, isSigner: false, isWritable: true },
    { pubkey: userMiner, isSigner: false, isWritable: true },
    {
      pubkey: referrerMiner ?? programId,
      isSigner: false,
      isWritable: Boolean(referrerMiner),
    },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ];

  const ix = new TransactionInstruction({
    programId,
    keys,
    data: Buffer.from(data),
  });

  const tx = new Transaction().add(ix);
  tx.feePayer = user;
  const latest = await connection.getLatestBlockhash();
  tx.recentBlockhash = latest.blockhash;
  return tx;
}

export async function buildSimpleUserActionTx(params: {
  connection: Connection;
  programId: PublicKey;
  user: PublicKey;
  treasury?: PublicKey;
  action: "overclock_reactor" | "extract_plasma" | "upgrade_reactor";
}): Promise<Transaction> {
  const { connection, programId, user, treasury, action } = params;
  const { globalConfig, vault, userMiner } = deriveReactorPdas(programId, user);
  if (!userMiner) throw new Error("Missing userMiner PDA");

  const disc = await anchorDiscriminator(action);

  const keys =
    action === "extract_plasma"
      ? [
          { pubkey: user, isSigner: true, isWritable: true },
          { pubkey: globalConfig, isSigner: false, isWritable: true },
          { pubkey: vault, isSigner: false, isWritable: true },
          { pubkey: treasury ?? user, isSigner: false, isWritable: true },
          { pubkey: userMiner, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ]
      : [
          { pubkey: user, isSigner: true, isWritable: true },
          { pubkey: globalConfig, isSigner: false, isWritable: true },
          { pubkey: userMiner, isSigner: false, isWritable: true },
        ];

  const ix = new TransactionInstruction({
    programId,
    keys,
    data: Buffer.from(disc),
  });

  const tx = new Transaction().add(ix);
  tx.feePayer = user;
  const latest = await connection.getLatestBlockhash();
  tx.recentBlockhash = latest.blockhash;
  return tx;
}
