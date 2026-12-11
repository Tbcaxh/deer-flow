import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  approveSkillSubmission,
  deleteSkill,
  enableSkill,
  loadSkillSubmissions,
  publishSkill,
  rejectSkillSubmission,
  SkillRequestError,
  submitSkillForReview,
  unpublishSkill,
  uploadSkillArchive,
  withdrawSkillSubmission,
} from "./api";

import { loadSkills } from ".";

export function useSkills() {
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["skills"],
    queryFn: () => loadSkills(),
    retry: (count, err) => !(err instanceof SkillRequestError) && count < 3,
  });
  return { skills: data ?? [], isLoading, isFetching, error, refetch };
}

export function useEnableSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      skillName,
      enabled,
    }: {
      skillName: string;
      enabled: boolean;
    }) => {
      await enableSkill(skillName, enabled);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skills"] });
    },
  });
}

export function useDeleteSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteSkill,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skills"] });
    },
  });
}

export function usePublishSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      skillName,
      overwrite,
    }: {
      skillName: string;
      overwrite?: boolean;
    }) => publishSkill(skillName, { overwrite }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skills"] });
    },
  });
}

export function useUnpublishSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: unpublishSkill,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skills"] });
    },
  });
}

export function useSkillSubmissions() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["skill-submissions"],
    queryFn: () => loadSkillSubmissions(),
    retry: (count, err) => !(err instanceof SkillRequestError) && count < 3,
  });
  return { submissions: data ?? [], isLoading, error };
}

// A submission or a decision changes both the queue and the catalog: approval
// puts a package into the public set, and a rejection is visible on the
// submitter's own card.
function useSubmissionMutation<TVariables, TResult>(
  mutationFn: (variables: TVariables) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill-submissions"] });
    },
  });
}

export function useSubmitSkillForReview() {
  return useSubmissionMutation(
    ({ skillName, note }: { skillName: string; note?: string }) =>
      submitSkillForReview(skillName, note),
  );
}

export function useApproveSkillSubmission() {
  return useSubmissionMutation(
    ({ id, overwrite }: { id: string; overwrite?: boolean }) =>
      approveSkillSubmission(id, { overwrite }),
  );
}

export function useRejectSkillSubmission() {
  return useSubmissionMutation(
    ({ id, reason }: { id: string; reason: string }) =>
      rejectSkillSubmission(id, reason),
  );
}

export function useWithdrawSkillSubmission() {
  return useSubmissionMutation((id: string) => withdrawSkillSubmission(id));
}

export function useUploadSkillArchive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: uploadSkillArchive,
    onSuccess: (result) => {
      if (result.success) {
        void queryClient.invalidateQueries({ queryKey: ["skills"] });
      }
    },
  });
}
