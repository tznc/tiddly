import «trash-core.def»

set_option velvet.semantics.termination "total"

prove_correct isJournalByConfiguredTags by
  velvet_vcgen [isJournalByConfiguredTags] with finish [isJournalByConfiguredTags_iff]

prove_correct uniqueRestoreTitle by
  velvet_vcgen [uniqueRestoreTitle] with finish [String.empty_append]
