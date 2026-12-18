# Facebook photo galleries in OiK social publishing

Select Facebook and Photos + text, choose up to 10 JPEG/PNG files (8 MB each), add or remove attachments, then submit for approval. The approval queue displays every photo in the selected order. The CRM uses MongoDB chunk storage and binds every asset to the record in one transaction. Internal previews require access; provider URLs become readable only in existing publication states.

After approval, Post now or Schedule uses Meta's documented unpublished photo uploads followed by one Page feed request containing attached_media IDs. It never publishes a partial photo gallery or automatically retries an uncertain provider submission. Temporary staged photos are not separate feed posts. Existing single photos, one MP4 video, text/link posts and other channels are unchanged. Multiple videos or mixed photo/video posts are not enabled: a supported organic Page API for those combinations has not been verified. The 10-photo cap is a CRM policy; existing 20 files/250 MB daily per-user upload quota also applies.

Meta documentation: https://developers.facebook.com/docs/graph-api/reference/page/photos/

Smoke-test with a real connected test Page: submit 2–3 images, preview all as a reviewer, approve, publish now, verify one Facebook post with all images and caption; repeat for scheduled posting and test rejection, missing assets, single video, and single photo. Check the Facebook Page before trying again if delivery is uncertain.
