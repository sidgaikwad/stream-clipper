"use client"

import { RiAddLine, RiExternalLinkLine, RiInstagramLine, RiSparkling2Line } from "@remixicon/react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { InferResponseType } from "hono/client"
import * as React from "react"

import { ConfirmDialog } from "@/components/common/confirm-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { apiClient, unwrap } from "@/lib/api/client"
import {
  captionFromSuggestion,
  captionProblem,
  hashtagCount,
  instagramConnectResult,
  MAX_CAPTION,
  MAX_HASHTAGS,
  postLine,
} from "@/lib/instagram"
import { copyNote, type PostCopy } from "@/lib/shorts"
import { relativeTime } from "@/lib/time"

type Account = InferResponseType<
  typeof apiClient.v1.instagram.accounts.$get,
  200
>["data"]["accounts"][number]
type Post = InferResponseType<
  typeof apiClient.v1.instagram.posts.$get,
  200
>["data"]["posts"][number]

const ACCOUNTS_KEY = ["instagram", "accounts"]
const POSTS_KEY = ["instagram", "posts"]
const ACTIVE_REFRESH_MS = 3_000

export const useInstagramAccounts = () =>
  useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.instagram.accounts.$get())
      if (error) throw new Error(error.message)
      return data
    },
    queryKey: ACCOUNTS_KEY,
  })

export const useInstagramPosts = () =>
  useQuery({
    queryFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.instagram.posts.$get())
      if (error) throw new Error(error.message)
      return data.posts
    },
    queryKey: POSTS_KEY,
    refetchInterval: (query) =>
      query.state.data?.some((post) => post.status === "queued" || post.status === "running")
        ? ACTIVE_REFRESH_MS
        : false,
  })

// The connected Instagram accounts, Connect and Disconnect, and the setup note when the server has no Meta app yet.
export function InstagramAccounts() {
  const queryClient = useQueryClient()
  const accounts = useInstagramAccounts()
  const [pendingDisconnect, setPendingDisconnect] = React.useState<Account | null>(null)

  // Facebook's round trip ends back here with the outcome in the address; it is shown once and taken out.
  React.useEffect(() => {
    const result = instagramConnectResult(window.location.search)
    if (!result) return
    // Deferred a tick, and never cancelled: this effect runs before the app's Toaster has subscribed, and a development re-run finds the address already cleared.
    setTimeout(() => toast.add({ title: result.message, type: result.ok ? "success" : "error" }))
    const url = new URL(window.location.href)
    for (const key of ["account", "instagram", "message"]) url.searchParams.delete(key)
    window.history.replaceState(null, "", url)
    void queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY })
  }, [queryClient])

  const connect = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(apiClient.v1.instagram.connect.$post())
      if (error) throw new Error(error.message)
      return data.url
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (url) => window.location.assign(url),
  })

  const disconnect = useMutation({
    mutationFn: async (account: Account) => {
      const { error } = await unwrap(
        apiClient.v1.instagram.accounts[":id"].$delete({ param: { id: account.id } }),
      )
      if (error) throw new Error(error.message)
      return account
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSettled: async () => {
      setPendingDisconnect(null)
      await queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY })
    },
    onSuccess: (account) =>
      toast.add({ title: `Disconnected @${account.username}`, type: "success" }),
  })

  if (accounts.isPending) return <Spinner />
  if (accounts.isError) {
    return <p className="text-destructive text-sm">{accounts.error.message}</p>
  }
  if (!accounts.data.configured) {
    return (
      <Alert>
        <RiInstagramLine />
        <AlertTitle>Instagram posting is not set up</AlertTitle>
        <AlertDescription>
          Create a Meta app of type Business with the Instagram product and Facebook Login for
          Business, put its ID and secret in .env as META_APP_ID and META_APP_SECRET, and restart.
          The README walks through it.
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <>
      {accounts.data.accounts.length > 0 && (
        <ItemGroup className="mb-3 gap-2">
          {accounts.data.accounts.map((account) => (
            <Item key={account.id} variant="outline" size="sm">
              <ItemContent>
                <ItemTitle>
                  <RiInstagramLine />@{account.username}
                </ItemTitle>
                <ItemDescription>
                  Connected {relativeTime(account.createdAt, new Date())}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button variant="ghost" size="sm" onClick={() => setPendingDisconnect(account)}>
                  Disconnect
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}
      <Button variant="outline" disabled={connect.isPending} onClick={() => connect.mutate()}>
        {connect.isPending ? <Spinner /> : <RiAddLine />}
        {accounts.data.accounts.length ? "Connect another account" : "Connect Instagram"}
      </Button>
      <ConfirmDialog
        action="Disconnect"
        description="Posting to it stops until you connect it again. Reels already posted stay on Instagram."
        onConfirm={() => {
          if (pendingDisconnect) disconnect.mutate(pendingDisconnect)
        }}
        onOpenChange={(open) => {
          if (!open) setPendingDisconnect(null)
        }}
        open={pendingDisconnect !== null}
        pending={disconnect.isPending}
        title={pendingDisconnect ? `Disconnect @${pendingDisconnect.username}?` : "Disconnect?"}
      />
    </>
  )
}

// The Instagram button on a finished Short and the dialog behind it.
// copy, when the Short already has it written, fills the caption before anything is typed.
export function PostButton({ copy, shortId }: { copy?: PostCopy | null; shortId: string }) {
  const queryClient = useQueryClient()
  const accounts = useInstagramAccounts()
  const [open, setOpen] = React.useState(false)
  const [accountId, setAccountId] = React.useState("")
  const [caption, setCaption] = React.useState("")
  const [writtenBy, setWrittenBy] = React.useState<string | null>(null)

  const connected = accounts.data ? accounts.data.accounts : []
  const problem = accountId ? captionProblem(caption) : "Pick an account."

  const write = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.shorts[":id"].suggestion.$post({ param: { id: shortId } }),
      )
      if (error) throw new Error(error.message)
      return data.suggestion
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: (suggestion) => {
      setCaption(captionFromSuggestion(suggestion))
      setWrittenBy(copyNote(suggestion, "posting"))
    },
  })

  const post = useMutation({
    mutationFn: async () => {
      const { data, error } = await unwrap(
        apiClient.v1.instagram.posts.$post({ json: { accountId, caption, shortId } }),
      )
      if (error) throw new Error(error.message)
      return data.post
    },
    onError: (error) => toast.add({ title: error.message, type: "error" }),
    onSuccess: async (queued) => {
      setOpen(false)
      toast.add({ title: `Posting to @${queued.username}`, type: "success" })
      await queryClient.invalidateQueries({ queryKey: POSTS_KEY })
    },
  })

  if (!accounts.data?.configured || !connected.length) return null

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setAccountId(connected.length === 1 ? connected[0]!.id : "")
          setCaption(copy ? captionFromSuggestion(copy) : "")
          setWrittenBy(copy ? copyNote(copy, "posting") : null)
          setOpen(true)
        }}
      >
        <RiInstagramLine />
        Instagram
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-svh overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Post to Instagram</DialogTitle>
            <DialogDescription>
              Posted as a Reel. It takes a minute or two, most of it Instagram processing the video,
              and shows under the Short when it is live.
            </DialogDescription>
          </DialogHeader>
          <form
            id={`post-${shortId}`}
            onSubmit={(event) => {
              event.preventDefault()
              if (!problem) post.mutate()
            }}
          >
            <FieldGroup>
              <Field>
                <Button
                  type="button"
                  variant="outline"
                  className="sm:w-fit"
                  disabled={write.isPending}
                  onClick={() => write.mutate()}
                >
                  {write.isPending ? <Spinner /> : <RiSparkling2Line />}
                  {write.isPending ? "Writing" : "Write caption"}
                </Button>
                {writtenBy && <FieldDescription>{writtenBy}</FieldDescription>}
              </Field>
              <Field>
                <FieldLabel htmlFor={`post-account-${shortId}`}>Account</FieldLabel>
                <NativeSelect
                  id={`post-account-${shortId}`}
                  value={accountId}
                  onChange={(event) => setAccountId(event.target.value)}
                >
                  <NativeSelectOption value="">Pick an account</NativeSelectOption>
                  {connected.map((account) => (
                    <NativeSelectOption key={account.id} value={account.id}>
                      @{account.username}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor={`post-caption-${shortId}`}>Caption</FieldLabel>
                <Textarea
                  id={`post-caption-${shortId}`}
                  rows={7}
                  value={caption}
                  onChange={(event) => setCaption(event.target.value)}
                />
                <FieldDescription>
                  {[...caption].length} of {MAX_CAPTION} characters, {hashtagCount(caption)} of{" "}
                  {MAX_HASHTAGS} hashtags. Keep a link to each streamer&apos;s channel; Write adds
                  them.
                </FieldDescription>
              </Field>
            </FieldGroup>
          </form>
          <DialogFooter>
            {problem && <p className="text-muted-foreground mr-auto text-sm">{problem}</p>}
            <Button
              type="submit"
              form={`post-${shortId}`}
              disabled={problem !== null || post.isPending}
            >
              {post.isPending ? <Spinner /> : <RiInstagramLine />}
              Post Reel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// Where a Short has been posted on Instagram: one line per Reel, newest first, with the link once it is live.
export function ShortPosts({ posts }: { posts: Post[] }) {
  if (!posts.length) return null
  return (
    <ul className="text-muted-foreground mt-1 flex flex-col gap-1 text-sm">
      {posts.map((post) => (
        <li
          key={post.id}
          className={
            post.status === "failed"
              ? "text-destructive flex items-center gap-2"
              : "flex items-center gap-2"
          }
        >
          {post.status === "running" && <Spinner />}
          <span>{postLine(post)}</span>
          {post.permalink && (
            <a
              className="text-foreground inline-flex items-center gap-1 underline-offset-4 hover:underline"
              href={post.permalink}
              rel="noreferrer"
              target="_blank"
            >
              Open
              <RiExternalLinkLine className="size-3.5" />
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}
